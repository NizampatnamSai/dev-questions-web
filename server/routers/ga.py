"""
General Awareness (Current Affairs) — upload, organise, read, highlight and
ask AI about the user's own weekly/monthly current-affairs PDFs.

Every record is owned by one user and every query is scoped by userId, so a
user can only ever see, download, edit or delete their own uploads.

Exam-agnostic on purpose: nothing here is IBPS-specific, so the same module
can back SBI PO / RBI Grade B pages later — the exam only matters to the AI
prompts (see utils/ga_ai.EXAMS).

Processing pipeline: upload → original stored in GridFS (status "pending")
→ background task extracts page text into chunks + embedded images
(status "processing" → "done" / "failed"). The upload request returns as soon
as the original is stored; the client polls the record while it processes.
"""
from __future__ import annotations

import asyncio
import hashlib
import logging
import os
import re
import tempfile
import zipfile
from datetime import datetime, timezone

from bson import ObjectId
from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.encoders import jsonable_encoder
from fastapi.responses import FileResponse, Response, StreamingResponse
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask

from deps import current_user, is_locked_out, require_ai_enabled
from db_mongo import col_users
from utils import ga_ai, ga_extract
from utils.ga_naming import (MONTHS, default_title, download_name, majority_month, month_bounds,
                             parse_date, period_label, search_blob, week_of_month)
from utils.ga_storage import (col_ga_ai_saved, col_ga_bookmarks, col_ga_chunks, col_ga_highlights,
                              col_ga_images, col_ga_pdfs, create_media_token, decode_media_token,
                              ga_bucket)

log = logging.getLogger(__name__)
router = APIRouter()

SOURCES = ["Adda247", "Oliveboard", "Unicorn", "Other"]
TYPES = ["weekly", "monthly"]
CATEGORIES = ["Banking", "Economy", "Appointments", "Awards", "Schemes", "Sports", "International",
              "National", "States", "Defence", "Science & Tech", "Reports & Indices", "Days & Events",
              "Obituaries", "Static GK", "Other"]
COLORS = ["yellow", "green", "blue", "pink", "orange"]
EXAM_IDS = list(ga_ai.EXAMS)

MAX_PDF_BYTES = int(os.getenv("GA_MAX_PDF_MB", "40")) * 1024 * 1024
MAX_ZIP_BYTES = int(os.getenv("GA_MAX_ZIP_MB", "600")) * 1024 * 1024
MAX_ZIP_FILES = 200

_tasks: set[asyncio.Task] = set()
_extract_slots = asyncio.Semaphore(int(os.getenv("GA_EXTRACT_CONCURRENCY", "1")))


# ── helpers ───────────────────────────────────────────────────────────────────

def _now():
    return datetime.now(timezone.utc)


def _oid(s: str) -> ObjectId:
    try:
        return ObjectId(s)
    except Exception:
        raise HTTPException(404, "Not found")


def _out(doc: dict | None) -> dict | None:
    if not doc:
        return doc
    doc = dict(doc)
    doc["id"] = str(doc.pop("_id"))
    for k in ("fileId",):
        doc.pop(k, None)
    doc.pop("searchBlob", None)
    doc.pop("userId", None)
    return doc


async def _own_pdf(user_id: str, pdf_id: str) -> dict:
    doc = await col_ga_pdfs().find_one({"_id": _oid(pdf_id), "userId": user_id})
    if not doc:
        raise HTTPException(404, "PDF not found")
    return doc


async def media_user(t: str | None = Query(default=None), authorization: str = Header(default="")) -> dict:
    """Auth for file/image URLs: a normal Bearer header (axios), or a
    short-lived media token in ?t= (for <img src>/<a download>, which can't
    send headers). The account is re-checked on every request."""
    if authorization.startswith("Bearer "):
        return await current_user(authorization)
    uid = decode_media_token(t or "")
    if not uid:
        raise HTTPException(401, "Link expired — reopen it from the app.")
    doc = await col_users().find_one({"_id": _oid(uid)})
    if not doc or is_locked_out(doc):
        raise HTTPException(401, "Not authorised")
    return {"id": uid, "role": doc.get("role")}


def _content_disposition(name: str, attachment: bool) -> str:
    ascii_name = re.sub(r'[^A-Za-z0-9._ -]', "_", name)
    from urllib.parse import quote
    kind = "attachment" if attachment else "inline"
    return f"{kind}; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(name)}"


async def _read_upload(file: UploadFile) -> bytes:
    name = (file.filename or "").lower()
    if not name.endswith(".pdf") and file.content_type not in ("application/pdf", "application/x-pdf"):
        raise HTTPException(400, "Only PDF files are supported.")
    buf = bytearray()
    while True:
        part = await file.read(1024 * 1024)
        if not part:
            break
        buf.extend(part)
        if len(buf) > MAX_PDF_BYTES:
            raise HTTPException(413, f"PDF too large — the limit is {MAX_PDF_BYTES // (1024 * 1024)} MB.")
    data = bytes(buf)
    if not data:
        raise HTTPException(400, "The file is empty.")
    if not data[:1024].lstrip().startswith(b"%PDF-") and b"%PDF-" not in data[:1024]:
        raise HTTPException(400, "That file isn't a valid PDF.")
    try:
        pages = await asyncio.to_thread(ga_extract.page_count, data)
    except Exception:
        raise HTTPException(400, "Couldn't open this PDF — it may be damaged or password-protected.")
    if pages < 1:
        raise HTTPException(400, "This PDF has no pages.")
    return data


def _validate_meta(*, source: str, source_name: str, type_: str, start: str | None, end: str | None,
                   month: int | None, year: int | None, title: str | None, description: str | None) -> dict:
    if source not in SOURCES:
        raise HTTPException(422, f"Source must be one of {', '.join(SOURCES)}.")
    if type_ not in TYPES:
        raise HTTPException(422, "Type must be weekly or monthly.")
    s, e = parse_date(start), parse_date(end)
    if type_ == "monthly":
        if not month or not year:
            raise HTTPException(422, "Month and year are required for a monthly PDF.")
        if not 1 <= int(month) <= 12 or not 2000 <= int(year) <= 2100:
            raise HTTPException(422, "Invalid month or year.")
        ms, me = month_bounds(int(year), int(month))
        s, e = s or ms, e or me
    else:
        if not s or not e:
            raise HTTPException(422, "Start and end dates are required for a weekly PDF.")
    if e < s:
        raise HTTPException(422, "End date can't be before the start date.")
    if (e - s).days > 62:
        raise HTTPException(422, "Date range is too long — keep it within two months.")
    if type_ == "weekly":
        if month and year:
            month, year = int(month), int(year)
        else:
            year, month = majority_month(s, e)
    meta = {
        "source": source,
        "sourceName": (source_name or "").strip()[:60] if source == "Other" else "",
        "type": type_,
        "startDate": s.isoformat(),
        "endDate": e.isoformat(),
        "month": int(month),
        "year": int(year),
        "description": (description or "").strip()[:2000],
    }
    if meta["sourceName"]:
        meta["source"] = "Other"
    meta["title"] = (title or "").strip()[:200] or default_title({**meta, "source": meta["sourceName"] or source})
    if type_ == "weekly":
        meta["week"] = week_of_month(s, meta["year"], meta["month"])
    else:
        meta["week"] = None
    meta["periodLabel"] = period_label(meta)
    return meta


async def _find_duplicate(user_id: str, meta: dict, exclude_id: ObjectId | None = None, sha: str | None = None):
    q = {"userId": user_id, "source": meta["source"], "sourceName": meta["sourceName"], "type": meta["type"]}
    if meta["type"] == "monthly":
        q.update({"year": meta["year"], "month": meta["month"]})
    else:
        q.update({"startDate": meta["startDate"], "endDate": meta["endDate"]})
    if exclude_id:
        q["_id"] = {"$ne": exclude_id}
    doc = await col_ga_pdfs().find_one(q)
    if doc:
        return "same_period", doc
    if sha:
        sq = {"userId": user_id, "sha256": sha}
        if exclude_id:
            sq["_id"] = {"$ne": exclude_id}
        doc = await col_ga_pdfs().find_one(sq)
        if doc:
            return "same_file", doc
    return None, None


def _dup_error(kind: str, doc: dict):
    msg = ("A PDF from this source for the same period already exists."
           if kind == "same_period" else "This exact file is already uploaded.")
    raise HTTPException(409, jsonable_encoder({"code": "duplicate", "kind": kind, "message": msg, "existing": _out(doc)}))


async def _denormalise_children(pdf: dict):
    """Highlights carry the PDF's title/source/period so the My Highlights
    list filters by month/source without a join — keep them in step."""
    await col_ga_highlights().update_many(
        {"pdfId": str(pdf["_id"])},
        {"$set": {"pdfTitle": pdf["title"], "source": pdf["source"], "sourceName": pdf.get("sourceName", ""),
                  "type": pdf["type"], "year": pdf["year"], "month": pdf["month"],
                  "periodLabel": pdf["periodLabel"]}},
    )
    await col_ga_bookmarks().update_many({"pdfId": str(pdf["_id"])}, {"$set": {"pdfTitle": pdf["title"]}})


async def _delete_images(pdf_id: str):
    imgs = await col_ga_images().find({"pdfId": pdf_id}, {"fileId": 1}).to_list(1000)
    await col_ga_images().delete_many({"pdfId": pdf_id})
    for im in imgs:
        # Identical images are stored once per user and shared — only drop the
        # bytes when nothing else still points at them.
        if not await col_ga_images().find_one({"fileId": im["fileId"]}, {"_id": 1}):
            try:
                await ga_bucket().delete(im["fileId"])
            except Exception:
                pass


async def _clear_extracted(pdf_id: str):
    await col_ga_chunks().delete_many({"pdfId": pdf_id})
    await _delete_images(pdf_id)


# ── background processing ─────────────────────────────────────────────────────

def _queue(pdf_id: str):
    t = asyncio.create_task(_process(pdf_id))
    _tasks.add(t)
    t.add_done_callback(_tasks.discard)


async def _process(pdf_id: str):
    async with _extract_slots:
        pdfs = col_ga_pdfs()
        doc = await pdfs.find_one({"_id": ObjectId(pdf_id)})
        if not doc:
            return
        file_id = doc["fileId"]
        await pdfs.update_one({"_id": doc["_id"]}, {"$set": {"extractedTextStatus": "processing",
                                                              "imageExtractionStatus": "processing"}})
        try:
            stream = await ga_bucket().open_download_stream(file_id)
            raw = await stream.read()
            res = await asyncio.to_thread(ga_extract.extract, raw, True)
        except Exception as e:
            log.exception("GA extraction failed for %s", pdf_id)
            await pdfs.update_one({"_id": doc["_id"]}, {"$set": {
                "extractedTextStatus": "failed", "imageExtractionStatus": "failed",
                "extractError": f"Couldn't read this PDF: {str(e)[:160]}"}})
            return

        # The PDF may have been deleted or replaced while we were working.
        cur = await pdfs.find_one({"_id": doc["_id"]}, {"fileId": 1})
        if not cur or cur["fileId"] != file_id:
            return

        await _clear_extracted(pdf_id)
        uid = doc["userId"]
        if res.chunks:
            await col_ga_chunks().insert_many([{**c, "userId": uid, "pdfId": pdf_id} for c in res.chunks])
        text_chars = sum(len(p) for p in res.pages)
        text_status = "done" if text_chars >= 200 else "no_text"

        saved = 0
        for im in res.images:
            existing = await col_ga_images().find_one({"userId": uid, "sha256": im.sha256}, {"fileId": 1})
            if existing:
                fid = existing["fileId"]
            else:
                fid = await ga_bucket().upload_from_stream(
                    f"p{im.page}.{'jpg' if im.content_type == 'image/jpeg' else 'png'}", im.data,
                    metadata={"userId": uid, "kind": "image", "contentType": im.content_type})
            await col_ga_images().insert_one({
                "userId": uid, "pdfId": pdf_id, "page": im.page, "fileId": fid,
                "contentType": im.content_type, "width": im.width, "height": im.height,
                "bytes": len(im.data), "sha256": im.sha256, "createdAt": _now()})
            saved += 1

        # Deleted mid-save? Clean up what we just wrote.
        if not await pdfs.find_one({"_id": doc["_id"]}, {"_id": 1}):
            await _clear_extracted(pdf_id)
            return

        await pdfs.update_one({"_id": doc["_id"]}, {"$set": {
            "extractedTextStatus": text_status,
            "imageExtractionStatus": "done" if not res.image_error else ("done" if saved else "failed"),
            "pageCount": res.page_count,
            "topicCount": len(res.chunks),
            "imageCount": saved,
            "textChars": text_chars,
            "extractError": ("No selectable text found — this looks like a scanned PDF, so search and AI can't read it."
                             if text_status == "no_text" else None),
            "processedAt": _now(),
        }})


async def resume_pending():
    """Re-queue PDFs whose processing was cut off by a server restart."""
    try:
        async for d in col_ga_pdfs().find({"extractedTextStatus": {"$in": ["pending", "processing"]}}, {"_id": 1}):
            _queue(str(d["_id"]))
    except Exception as e:
        log.warning("GA resume_pending failed: %s", e)


# ── meta / stats ──────────────────────────────────────────────────────────────

@router.get("/meta")
async def meta(user=Depends(current_user)):
    return {"sources": SOURCES, "types": TYPES, "categories": CATEGORIES, "colors": COLORS,
            "exams": [{"id": k, "name": v[0]} for k, v in ga_ai.EXAMS.items()],
            "maxPdfMb": MAX_PDF_BYTES // (1024 * 1024)}


@router.get("/media-token")
async def media_token(user=Depends(current_user)):
    token, exp = create_media_token(user["id"])
    return {"token": token, "expiresAt": exp}


@router.get("/stats")
async def stats(user=Depends(current_user)):
    uid = user["id"]
    agg = await col_ga_pdfs().aggregate([
        {"$match": {"userId": uid}},
        {"$group": {"_id": "$type", "n": {"$sum": 1}, "topics": {"$sum": {"$ifNull": ["$topicCount", 0]}},
                    "images": {"$sum": {"$ifNull": ["$imageCount", 0]}}}},
    ]).to_list(10)
    by = {a["_id"]: a for a in agg}
    processing = await col_ga_pdfs().count_documents({"userId": uid, "extractedTextStatus": {"$in": ["pending", "processing"]}})
    return {
        "monthly": by.get("monthly", {}).get("n", 0),
        "weekly": by.get("weekly", {}).get("n", 0),
        "topics": sum(a.get("topics", 0) for a in agg),
        "images": sum(a.get("images", 0) for a in agg),
        "highlights": await col_ga_highlights().count_documents({"userId": uid}),
        "bookmarks": await col_ga_bookmarks().count_documents({"userId": uid}),
        "processing": processing,
    }


# ── library ───────────────────────────────────────────────────────────────────

SORTS = {
    "latest": [("year", -1), ("month", -1), ("type", 1), ("startDate", 1)],
    "oldest": [("year", 1), ("month", 1), ("type", 1), ("startDate", 1)],
    "source": [("source", 1), ("sourceName", 1), ("year", -1), ("month", -1), ("startDate", 1)],
    "alpha": [("title", 1)],
}


async def _text_match_pdf_ids(uid: str, q: str) -> set[str]:
    ids: set[str] = set()
    try:
        ids |= set(await col_ga_chunks().distinct("pdfId", {"userId": uid, "$text": {"$search": q}}))
    except Exception:
        pass
    rx = {"$regex": re.escape(q), "$options": "i"}
    ids |= set(await col_ga_highlights().distinct("pdfId", {"userId": uid, "$or": [{"text": rx}, {"note": rx}]}))
    ids |= set(await col_ga_bookmarks().distinct("pdfId", {"userId": uid, "$or": [{"title": rx}, {"note": rx}]}))
    return ids


@router.get("/pdfs")
async def list_pdfs(
    source: str | None = None, type: str | None = None, year: int | None = None, month: int | None = None,
    date_from: str | None = Query(default=None, alias="from"), date_to: str | None = Query(default=None, alias="to"),
    q: str | None = None, highlighted: bool = False, bookmarked: bool = False,
    sort: str = "latest", skip: int = 0, limit: int = Query(default=60, le=200),
    user=Depends(current_user),
):
    uid = user["id"]
    f: dict = {"userId": uid}
    if source:
        f["source"] = {"$in": [s for s in source.split(",") if s]}
    if type in TYPES:
        f["type"] = type
    if year:
        f["year"] = year
    if month:
        f["month"] = month
    if date_from:
        f["endDate"] = {"$gte": date_from[:10]}
    if date_to:
        f["startDate"] = {"$lte": date_to[:10]}
    id_sets = []
    if highlighted:
        id_sets.append(set(await col_ga_highlights().distinct("pdfId", {"userId": uid})))
    if bookmarked:
        id_sets.append(set(await col_ga_bookmarks().distinct("pdfId", {"userId": uid})))
    if id_sets:
        allowed = set.intersection(*id_sets)
        f["_id"] = {"$in": [ObjectId(i) for i in allowed if ObjectId.is_valid(i)]}
    if q and q.strip():
        qs = q.strip()[:200]
        text_ids = await _text_match_pdf_ids(uid, qs)
        f["$or"] = [{"searchBlob": {"$regex": re.escape(qs.lower())}},
                    {"_id": {"$in": [ObjectId(i) for i in text_ids if ObjectId.is_valid(i)]}}]

    total = await col_ga_pdfs().count_documents(f)
    docs = await col_ga_pdfs().find(f).sort(SORTS.get(sort, SORTS["latest"])).skip(max(skip, 0)).limit(limit).to_list(limit)
    ids = [str(d["_id"]) for d in docs]
    hcounts = {a["_id"]: a["n"] for a in await col_ga_highlights().aggregate([
        {"$match": {"userId": uid, "pdfId": {"$in": ids}}}, {"$group": {"_id": "$pdfId", "n": {"$sum": 1}}}]).to_list(None)}
    bcounts = {a["_id"]: a["n"] for a in await col_ga_bookmarks().aggregate([
        {"$match": {"userId": uid, "pdfId": {"$in": ids}}}, {"$group": {"_id": "$pdfId", "n": {"$sum": 1}}}]).to_list(None)}
    items = []
    for d in docs:
        o = _out(d)
        o["highlightCount"] = hcounts.get(o["id"], 0)
        o["bookmarkCount"] = bcounts.get(o["id"], 0)
        o["downloadName"] = download_name({**d, "source": d.get("sourceName") or d["source"]})
        items.append(o)
    years = sorted(await col_ga_pdfs().distinct("year", {"userId": uid}), reverse=True)
    return {"items": items, "total": total, "hasMore": skip + len(items) < total, "years": years}


@router.get("/pdfs/{pdf_id}")
async def get_pdf(pdf_id: str, user=Depends(current_user)):
    d = await _own_pdf(user["id"], pdf_id)
    o = _out(d)
    o["downloadName"] = download_name({**d, "source": d.get("sourceName") or d["source"]})
    return o


@router.post("/pdfs")
async def upload_pdf(
    file: UploadFile = File(...),
    source: str = Form(...), type: str = Form(...),
    startDate: str = Form(""), endDate: str = Form(""),
    month: int | None = Form(None), year: int | None = Form(None),
    title: str = Form(""), description: str = Form(""), sourceName: str = Form(""),
    replaceId: str = Form(""),
    user=Depends(current_user),
):
    uid = user["id"]
    meta = _validate_meta(source=source, source_name=sourceName, type_=type, start=startDate, end=endDate,
                          month=month, year=year, title=title, description=description)
    data = await _read_upload(file)
    sha = hashlib.sha256(data).hexdigest()
    target = await _own_pdf(uid, replaceId) if replaceId else None
    kind, dup = await _find_duplicate(uid, meta, exclude_id=target["_id"] if target else None, sha=sha)
    if dup:
        _dup_error(kind, dup)

    fname = (file.filename or "current-affairs.pdf")[:180]
    fid = await ga_bucket().upload_from_stream(fname, data, metadata={"userId": uid, "kind": "pdf",
                                                                      "contentType": "application/pdf"})
    fields = {**meta, "fileName": fname, "fileSize": len(data), "sha256": sha,
              "extractedTextStatus": "pending", "imageExtractionStatus": "pending", "extractError": None,
              "topicCount": 0, "imageCount": 0, "updatedAt": _now()}
    fields["searchBlob"] = search_blob({**fields, "fileName": fname})
    try:
        fields["pageCount"] = await asyncio.to_thread(ga_extract.page_count, data)
    except Exception:
        fields["pageCount"] = None

    if target:
        old_fid = target["fileId"]
        await col_ga_pdfs().update_one({"_id": target["_id"]}, {"$set": {**fields, "fileId": fid}})
        await _clear_extracted(str(target["_id"]))
        try:
            await ga_bucket().delete(old_fid)
        except Exception:
            pass
        doc = await col_ga_pdfs().find_one({"_id": target["_id"]})
        await _denormalise_children(doc)
    else:
        r = await col_ga_pdfs().insert_one({**fields, "userId": uid, "fileId": fid, "uploadedAt": _now()})
        doc = await col_ga_pdfs().find_one({"_id": r.inserted_id})
    _queue(str(doc["_id"]))
    return _out(doc)


class PdfPatch(BaseModel):
    source: str | None = None
    sourceName: str | None = None
    type: str | None = None
    startDate: str | None = None
    endDate: str | None = None
    month: int | None = None
    year: int | None = None
    title: str | None = None
    description: str | None = None


@router.patch("/pdfs/{pdf_id}")
async def edit_pdf(pdf_id: str, body: PdfPatch, user=Depends(current_user)):
    uid = user["id"]
    d = await _own_pdf(uid, pdf_id)
    merged = {**d, **{k: v for k, v in body.model_dump().items() if v is not None}}
    type_changed = body.type is not None and body.type != d["type"]
    # An automatic title follows the new source/dates; a custom one is kept.
    was_auto = d["title"] == default_title({**d, "source": d.get("sourceName") or d["source"]})
    new_title = body.title if body.title is not None else d["title"]
    keep_title = "" if was_auto and new_title == d["title"] else new_title
    meta = _validate_meta(
        source=merged["source"], source_name=merged.get("sourceName", ""), type_=merged["type"],
        start=None if (type_changed and merged["type"] == "monthly" and body.startDate is None) else merged.get("startDate"),
        end=None if (type_changed and merged["type"] == "monthly" and body.endDate is None) else merged.get("endDate"),
        month=merged.get("month"), year=merged.get("year"),
        title=keep_title, description=merged.get("description"))
    kind, dup = await _find_duplicate(uid, meta, exclude_id=d["_id"])
    if dup:
        _dup_error(kind, dup)
    meta["searchBlob"] = search_blob({**meta, "fileName": d.get("fileName")})
    meta["updatedAt"] = _now()
    await col_ga_pdfs().update_one({"_id": d["_id"]}, {"$set": meta})
    doc = await col_ga_pdfs().find_one({"_id": d["_id"]})
    await _denormalise_children(doc)
    return _out(doc)


@router.put("/pdfs/{pdf_id}/file")
async def replace_file(pdf_id: str, file: UploadFile = File(...), user=Depends(current_user)):
    """Swap the original PDF, keeping its details, highlights and bookmarks.
    Extracted text and images are rebuilt from the new file."""
    uid = user["id"]
    d = await _own_pdf(uid, pdf_id)
    data = await _read_upload(file)
    sha = hashlib.sha256(data).hexdigest()
    other = await col_ga_pdfs().find_one({"userId": uid, "sha256": sha, "_id": {"$ne": d["_id"]}})
    if other:
        _dup_error("same_file", other)
    fname = (file.filename or d.get("fileName") or "current-affairs.pdf")[:180]
    fid = await ga_bucket().upload_from_stream(fname, data, metadata={"userId": uid, "kind": "pdf",
                                                                      "contentType": "application/pdf"})
    try:
        pc = await asyncio.to_thread(ga_extract.page_count, data)
    except Exception:
        pc = None
    await col_ga_pdfs().update_one({"_id": d["_id"]}, {"$set": {
        "fileId": fid, "fileName": fname, "fileSize": len(data), "sha256": sha, "pageCount": pc,
        "extractedTextStatus": "pending", "imageExtractionStatus": "pending", "extractError": None,
        "topicCount": 0, "imageCount": 0, "updatedAt": _now(),
        "searchBlob": search_blob({**d, "fileName": fname})}})
    await _clear_extracted(pdf_id)
    try:
        await ga_bucket().delete(d["fileId"])
    except Exception:
        pass
    _queue(pdf_id)
    return _out(await col_ga_pdfs().find_one({"_id": d["_id"]}))


@router.post("/pdfs/{pdf_id}/reprocess")
async def reprocess(pdf_id: str, user=Depends(current_user)):
    d = await _own_pdf(user["id"], pdf_id)
    await col_ga_pdfs().update_one({"_id": d["_id"]}, {"$set": {"extractedTextStatus": "pending",
                                                                "imageExtractionStatus": "pending", "extractError": None}})
    _queue(pdf_id)
    return {"ok": True}


@router.delete("/pdfs/{pdf_id}")
async def delete_pdf(pdf_id: str, user=Depends(current_user)):
    uid = user["id"]
    d = await _own_pdf(uid, pdf_id)
    await col_ga_pdfs().delete_one({"_id": d["_id"]})
    await _clear_extracted(pdf_id)
    h = await col_ga_highlights().delete_many({"userId": uid, "pdfId": pdf_id})
    b = await col_ga_bookmarks().delete_many({"userId": uid, "pdfId": pdf_id})
    # Saved AI answers keep their text; their citations to this PDF are marked
    # so the UI shows "PDF deleted" instead of a broken link.
    await col_ga_ai_saved().update_many(
        {"userId": uid, "sources.pdfId": pdf_id},
        {"$set": {"sources.$[s].deleted": True}}, array_filters=[{"s.pdfId": pdf_id}])
    try:
        await ga_bucket().delete(d["fileId"])
    except Exception:
        pass
    return {"ok": True, "deletedHighlights": h.deleted_count, "deletedBookmarks": b.deleted_count}


# ── files ─────────────────────────────────────────────────────────────────────

async def _stream_file(file_id) -> tuple:
    try:
        grid_out = await ga_bucket().open_download_stream(file_id)
    except Exception:
        raise HTTPException(404, "File missing from storage")

    async def gen():
        while True:
            chunk = await grid_out.readchunk()
            if not chunk:
                break
            yield chunk
    return gen(), grid_out.length


@router.get("/pdfs/{pdf_id}/file")
async def pdf_file(pdf_id: str, dl: int = 0, user=Depends(media_user)):
    d = await _own_pdf(user["id"], pdf_id)
    gen, length = await _stream_file(d["fileId"])
    name = download_name({**d, "source": d.get("sourceName") or d["source"]})
    return StreamingResponse(gen, media_type="application/pdf", headers={
        "Content-Length": str(length),
        "Content-Disposition": _content_disposition(name, bool(dl)),
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
    })


@router.get("/zip")
async def download_zip(ids: str, name: str = "current-affairs", user=Depends(media_user)):
    """ZIP of the chosen original PDFs (stored, not re-compressed — PDFs are
    already compressed, and this keeps the originals byte-identical)."""
    uid = user["id"]
    id_list = [i for i in dict.fromkeys(ids.split(",")) if ObjectId.is_valid(i)][:MAX_ZIP_FILES]
    if not id_list:
        raise HTTPException(400, "Nothing selected")
    docs = await col_ga_pdfs().find({"userId": uid, "_id": {"$in": [ObjectId(i) for i in id_list]}}).to_list(MAX_ZIP_FILES)
    if not docs:
        raise HTTPException(404, "No PDFs found")
    total = sum(d.get("fileSize", 0) for d in docs)
    if total > MAX_ZIP_BYTES:
        raise HTTPException(413, f"Selection is {total // (1024 * 1024)} MB — the ZIP limit is "
                                 f"{MAX_ZIP_BYTES // (1024 * 1024)} MB. Download in smaller batches.")
    docs.sort(key=lambda d: (d["year"], d["month"], d["type"] != "monthly", d["startDate"]))
    fd, path = tempfile.mkstemp(suffix=".zip", prefix="ga-")
    os.close(fd)
    try:
        used: set[str] = set()
        with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_STORED, allowZip64=True) as zf:
            for d in docs:
                base = download_name({**d, "source": d.get("sourceName") or d["source"]})
                fname, n = base, 2
                while fname.lower() in used:
                    fname = base[:-4] + f"_{n}.pdf"
                    n += 1
                used.add(fname.lower())
                try:
                    grid_out = await ga_bucket().open_download_stream(d["fileId"])
                except Exception:
                    continue
                with zf.open(fname, "w", force_zip64=True) as w:
                    while True:
                        chunk = await grid_out.readchunk()
                        if not chunk:
                            break
                        w.write(chunk)
    except Exception:
        os.remove(path)
        raise
    safe = re.sub(r"[^A-Za-z0-9._-]+", "-", name).strip("-")[:80] or "current-affairs"
    return FileResponse(path, media_type="application/zip", filename=f"{safe}.zip",
                        background=BackgroundTask(os.remove, path))


# ── extracted content ─────────────────────────────────────────────────────────

@router.get("/pdfs/{pdf_id}/search")
async def search_in_pdf(pdf_id: str, q: str, user=Depends(current_user)):
    """In-reader search over the extracted text — pages with a snippet each."""
    d = await _own_pdf(user["id"], pdf_id)
    q = q.strip()[:120]
    if len(q) < 2:
        return {"results": []}
    rx = re.compile(re.escape(q), re.I)
    pages: dict[int, dict] = {}
    async for c in col_ga_chunks().find({"pdfId": str(d["_id"])}, {"page": 1, "heading": 1, "text": 1}).sort([("page", 1), ("seq", 1)]):
        txt = ((c.get("heading") or "") + " " + c["text"]).strip()
        hits = list(rx.finditer(txt))
        if not hits:
            continue
        p = pages.setdefault(c["page"], {"page": c["page"], "count": 0, "snippet": ""})
        p["count"] += len(hits)
        if not p["snippet"]:
            m = hits[0]
            a, b = max(0, m.start() - 70), min(len(txt), m.end() + 90)
            p["snippet"] = ("…" if a else "") + txt[a:b] + ("…" if b < len(txt) else "")
    return {"results": list(pages.values())[:200]}


@router.get("/pdfs/{pdf_id}/images")
async def pdf_images(pdf_id: str, user=Depends(current_user)):
    d = await _own_pdf(user["id"], pdf_id)
    imgs = await col_ga_images().find({"pdfId": str(d["_id"])}).sort([("page", 1)]).to_list(500)
    return {"images": [{"id": str(i["_id"]), "page": i["page"], "width": i.get("width"), "height": i.get("height"),
                        "bytes": i.get("bytes"), "contentType": i.get("contentType")} for i in imgs]}


@router.get("/images/{image_id}")
async def image_file(image_id: str, user=Depends(media_user)):
    im = await col_ga_images().find_one({"_id": _oid(image_id), "userId": user["id"]})
    if not im:
        raise HTTPException(404, "Image not found")
    gen, length = await _stream_file(im["fileId"])
    return StreamingResponse(gen, media_type=im.get("contentType", "image/png"), headers={
        "Content-Length": str(length), "Cache-Control": "private, max-age=86400",
        "X-Content-Type-Options": "nosniff"})


# ── global search ─────────────────────────────────────────────────────────────

@router.get("/search")
async def search(q: str, skip: int = 0, limit: int = Query(default=20, le=50), user=Depends(current_user)):
    uid = user["id"]
    q = q.strip()[:200]
    if len(q) < 2:
        return {"pdfs": [], "pages": [], "highlights": [], "bookmarks": [], "hasMorePages": False}
    rx = {"$regex": re.escape(q), "$options": "i"}
    pdf_docs = await col_ga_pdfs().find({"userId": uid, "searchBlob": {"$regex": re.escape(q.lower())}}).sort(SORTS["latest"]).limit(20).to_list(20)
    pages, has_more = [], False
    try:
        cur = col_ga_chunks().find({"userId": uid, "$text": {"$search": q}},
                                   {"score": {"$meta": "textScore"}, "pdfId": 1, "page": 1, "heading": 1, "text": 1}
                                   ).sort([("score", {"$meta": "textScore"})]).skip(skip).limit(limit + 1)
        raw = await cur.to_list(limit + 1)
        has_more = len(raw) > limit
        raw = raw[:limit]
        pmeta = {str(p["_id"]): p for p in await col_ga_pdfs().find(
            {"_id": {"$in": [ObjectId(c["pdfId"]) for c in raw]}}, {"title": 1, "source": 1, "sourceName": 1, "periodLabel": 1, "type": 1}).to_list(None)}
        words = [w for w in re.findall(r"\w+", q) if len(w) > 2] or [q]
        wrx = re.compile("|".join(re.escape(w) for w in words), re.I)
        for c in raw:
            p = pmeta.get(c["pdfId"])
            if not p:
                continue
            txt = c["text"]
            m = wrx.search(txt)
            a = max(0, (m.start() if m else 0) - 80)
            snippet = ("…" if a else "") + txt[a:a + 260] + ("…" if a + 260 < len(txt) else "")
            pages.append({"pdfId": c["pdfId"], "page": c["page"], "heading": c.get("heading"), "snippet": snippet,
                          "pdfTitle": p["title"], "source": p.get("sourceName") or p["source"],
                          "periodLabel": p.get("periodLabel"), "type": p.get("type")})
    except Exception as e:
        log.warning("GA search failed: %s", e)
    hl = await col_ga_highlights().find({"userId": uid, "$or": [{"text": rx}, {"note": rx}, {"pdfTitle": rx}]}).sort("createdAt", -1).limit(20).to_list(20)
    bm = await col_ga_bookmarks().find({"userId": uid, "$or": [{"title": rx}, {"note": rx}]}).sort("createdAt", -1).limit(20).to_list(20)
    return {"pdfs": [_out(d) for d in pdf_docs], "pages": pages, "hasMorePages": has_more,
            "highlights": [_out(h) for h in hl], "bookmarks": [_out(b) for b in bm]}


# ── highlights ────────────────────────────────────────────────────────────────

class Rect(BaseModel):
    x: float
    y: float
    w: float
    h: float


class HighlightIn(BaseModel):
    pdfId: str
    page: int = Field(ge=1)
    text: str = Field(min_length=1, max_length=5000)
    color: str = "yellow"
    category: str = "Other"
    examRelevance: list[str] = []
    note: str = Field(default="", max_length=3000)
    rects: list[Rect] = []


class HighlightPatch(BaseModel):
    color: str | None = None
    category: str | None = None
    examRelevance: list[str] | None = None
    note: str | None = Field(default=None, max_length=3000)
    text: str | None = Field(default=None, max_length=5000)


def _clean_hl(color, category, exams):
    if color is not None and color not in COLORS:
        raise HTTPException(422, "Unknown colour")
    if category is not None and category not in CATEGORIES:
        raise HTTPException(422, "Unknown category")
    if exams is not None:
        exams = [e for e in exams if e in EXAM_IDS]
    return exams


@router.get("/highlights")
async def list_highlights(
    pdfId: str | None = None, year: int | None = None, month: int | None = None, source: str | None = None,
    category: str | None = None, exam: str | None = None, color: str | None = None, q: str | None = None,
    skip: int = 0, limit: int = Query(default=50, le=500), user=Depends(current_user),
):
    f: dict = {"userId": user["id"]}
    if pdfId:
        f["pdfId"] = pdfId
    if year:
        f["year"] = year
    if month:
        f["month"] = month
    if source:
        f["source"] = source
    if category:
        f["category"] = category
    if exam:
        f["examRelevance"] = exam
    if color:
        f["color"] = color
    if q and q.strip():
        rx = {"$regex": re.escape(q.strip()[:200]), "$options": "i"}
        f["$or"] = [{"text": rx}, {"note": rx}, {"pdfTitle": rx}]
    total = await col_ga_highlights().count_documents(f)
    sort = [("page", 1), ("createdAt", 1)] if pdfId else [("createdAt", -1)]
    docs = await col_ga_highlights().find(f).sort(sort).skip(max(skip, 0)).limit(limit).to_list(limit)
    return {"items": [_out(d) for d in docs], "total": total, "hasMore": skip + len(docs) < total}


@router.post("/highlights")
async def create_highlight(body: HighlightIn, user=Depends(current_user)):
    p = await _own_pdf(user["id"], body.pdfId)
    exams = _clean_hl(body.color, body.category, body.examRelevance)
    doc = {
        "userId": user["id"], "pdfId": body.pdfId, "page": body.page, "text": body.text.strip(),
        "color": body.color, "category": body.category, "examRelevance": exams, "note": body.note.strip(),
        "rects": [r.model_dump() for r in body.rects[:60]],
        "pdfTitle": p["title"], "source": p["source"], "sourceName": p.get("sourceName", ""), "type": p["type"],
        "year": p["year"], "month": p["month"], "periodLabel": p["periodLabel"],
        "createdAt": _now(), "updatedAt": _now(),
    }
    r = await col_ga_highlights().insert_one(doc)
    doc["_id"] = r.inserted_id
    return _out(doc)


@router.patch("/highlights/{hid}")
async def edit_highlight(hid: str, body: HighlightPatch, user=Depends(current_user)):
    exams = _clean_hl(body.color, body.category, body.examRelevance)
    upd = {k: v for k, v in body.model_dump().items() if v is not None}
    if exams is not None:
        upd["examRelevance"] = exams
    upd["updatedAt"] = _now()
    r = await col_ga_highlights().find_one_and_update({"_id": _oid(hid), "userId": user["id"]}, {"$set": upd}, return_document=True)
    if not r:
        raise HTTPException(404, "Highlight not found")
    return _out(r)


@router.delete("/highlights/{hid}")
async def delete_highlight(hid: str, user=Depends(current_user)):
    r = await col_ga_highlights().delete_one({"_id": _oid(hid), "userId": user["id"]})
    if not r.deleted_count:
        raise HTTPException(404, "Highlight not found")
    return {"ok": True}


# ── bookmarks ─────────────────────────────────────────────────────────────────

class BookmarkIn(BaseModel):
    pdfId: str
    page: int = Field(ge=1)
    title: str = Field(default="", max_length=200)
    note: str = Field(default="", max_length=3000)


class BookmarkPatch(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    note: str | None = Field(default=None, max_length=3000)


@router.get("/bookmarks")
async def list_bookmarks(pdfId: str | None = None, q: str | None = None, skip: int = 0,
                         limit: int = Query(default=50, le=500), user=Depends(current_user)):
    f: dict = {"userId": user["id"]}
    if pdfId:
        f["pdfId"] = pdfId
    if q and q.strip():
        rx = {"$regex": re.escape(q.strip()[:200]), "$options": "i"}
        f["$or"] = [{"title": rx}, {"note": rx}, {"pdfTitle": rx}]
    total = await col_ga_bookmarks().count_documents(f)
    sort = [("page", 1)] if pdfId else [("createdAt", -1)]
    docs = await col_ga_bookmarks().find(f).sort(sort).skip(max(skip, 0)).limit(limit).to_list(limit)
    pdf_ids = list({d["pdfId"] for d in docs})
    pm = {str(p["_id"]): p for p in await col_ga_pdfs().find(
        {"_id": {"$in": [ObjectId(i) for i in pdf_ids]}}, {"source": 1, "sourceName": 1, "periodLabel": 1, "type": 1}).to_list(None)}
    items = []
    for d in docs:
        o = _out(d)
        p = pm.get(d["pdfId"], {})
        o["source"] = p.get("sourceName") or p.get("source")
        o["periodLabel"] = p.get("periodLabel")
        o["type"] = p.get("type")
        items.append(o)
    return {"items": items, "total": total, "hasMore": skip + len(docs) < total}


@router.post("/bookmarks")
async def create_bookmark(body: BookmarkIn, user=Depends(current_user)):
    p = await _own_pdf(user["id"], body.pdfId)
    if p.get("pageCount") and body.page > p["pageCount"]:
        raise HTTPException(422, "Page is out of range")
    r = await col_ga_bookmarks().find_one_and_update(
        {"userId": user["id"], "pdfId": body.pdfId, "page": body.page},
        {"$set": {"title": body.title.strip() or f"Page {body.page}", "note": body.note.strip(),
                  "pdfTitle": p["title"], "updatedAt": _now()},
         "$setOnInsert": {"createdAt": _now()}},
        upsert=True, return_document=True)
    return _out(r)


@router.patch("/bookmarks/{bid}")
async def edit_bookmark(bid: str, body: BookmarkPatch, user=Depends(current_user)):
    upd = {k: v.strip() for k, v in body.model_dump().items() if v is not None}
    upd["updatedAt"] = _now()
    r = await col_ga_bookmarks().find_one_and_update({"_id": _oid(bid), "userId": user["id"]}, {"$set": upd}, return_document=True)
    if not r:
        raise HTTPException(404, "Bookmark not found")
    return _out(r)


@router.delete("/bookmarks/{bid}")
async def delete_bookmark(bid: str, user=Depends(current_user)):
    r = await col_ga_bookmarks().delete_one({"_id": _oid(bid), "userId": user["id"]})
    if not r.deleted_count:
        raise HTTPException(404, "Bookmark not found")
    return {"ok": True}


# ── AI assistant ──────────────────────────────────────────────────────────────

class Scope(BaseModel):
    kind: str = "all"        # pdf | pdfs | month | range | all | highlights
    pdfId: str | None = None
    pdfIds: list[str] = []
    year: int | None = None
    month: int | None = None
    start: str | None = None
    end: str | None = None
    # highlight filters (kind == "highlights")
    category: str | None = None
    source: str | None = None


class AskBody(BaseModel):
    question: str = Field(min_length=1, max_length=1500)
    scope: Scope = Scope()
    exam: str = "ibps-po"
    history: list[dict] = []


class McqBody(BaseModel):
    scope: Scope = Scope()
    exam: str = "ibps-po"
    count: int = Field(default=10, ge=3, le=10)
    topic: str = Field(default="", max_length=300)
    part: int = 0
    parts: int = Field(default=1, ge=1, le=4)
    avoid: list[str] = []
    fromText: str = Field(default="", max_length=8000)
    fromSources: list[dict] = []


async def _scope_pdfs(uid: str, scope: Scope) -> tuple[list[dict], str]:
    f: dict = {"userId": uid}
    k = scope.kind
    if k == "pdf":
        if not scope.pdfId:
            raise HTTPException(422, "Choose a PDF")
        f["_id"] = _oid(scope.pdfId)
    elif k == "pdfs":
        ids = [ObjectId(i) for i in scope.pdfIds if ObjectId.is_valid(i)][:12]
        if not ids:
            raise HTTPException(422, "Choose at least one PDF")
        f["_id"] = {"$in": ids}
    elif k == "month":
        if not scope.year or not scope.month:
            raise HTTPException(422, "Choose a month")
        f.update({"year": scope.year, "month": scope.month})
    elif k == "range":
        if not scope.start or not scope.end:
            raise HTTPException(422, "Choose a date range")
        f.update({"startDate": {"$lte": scope.end[:10]}, "endDate": {"$gte": scope.start[:10]}})
    docs = await col_ga_pdfs().find(f, {"fileId": 0, "searchBlob": 0}).sort(SORTS["latest"]).to_list(300)
    pdfs = []
    for d in docs:
        d["id"] = str(d.pop("_id"))
        d["source"] = d.get("sourceName") or d["source"]
        pdfs.append(d)
    if k == "pdf" and pdfs:
        label = pdfs[0]["title"]
    elif k == "pdfs":
        label = " vs ".join(p["title"] for p in pdfs[:4])
    elif k == "month":
        label = f"{MONTHS[scope.month - 1]} {scope.year}"
    elif k == "range":
        label = f"{scope.start} to {scope.end}"
    elif k == "highlights":
        label = "the user's highlights"
    else:
        label = "all uploaded PDFs"
    return pdfs, label


def _hl_filter(scope: Scope) -> dict:
    f = {}
    if scope.category:
        f["category"] = scope.category
    if scope.source:
        f["source"] = scope.source
    if scope.year:
        f["year"] = scope.year
    if scope.month:
        f["month"] = scope.month
    return f


def _no_content(pdfs: list[dict], highlights: bool) -> str:
    if highlights:
        return "You don't have any highlights in this scope yet — highlight text while reading a PDF, then ask again."
    if not pdfs:
        return "There are no uploaded PDFs in this scope. Upload a PDF or pick a different context."
    if any(p.get("extractedTextStatus") in ("pending", "processing") for p in pdfs):
        return "These PDFs are still being processed — text extraction takes a minute. Try again shortly."
    return "I couldn't find readable text in these PDFs (they may be scanned images), so I can't answer from them."


@router.post("/ai/ask")
async def ai_ask(body: AskBody, user=Depends(require_ai_enabled)):
    uid = user["id"]
    if not ga_ai.allow(uid):
        raise HTTPException(429, "Too many questions — wait a minute and try again.")
    pdfs, label = await _scope_pdfs(uid, body.scope)
    q = body.question.strip()
    spread = bool(re.search(r"summar|overview|revision|revise|important|focus|highlights?|key|compare|all|list|top", q, re.I))
    context, sources, coverage = await ga_ai.retrieve(uid, pdfs, q, body.exam, ga_ai.ANSWER_BUDGET, spread,
                                            highlights_only=body.scope.kind == "highlights",
                                            highlight_filter=_hl_filter(body.scope))
    if not context:
        return {"reply": _no_content(pdfs, body.scope.kind == "highlights"), "sources": [], "empty": True}
    history = [t for t in body.history if isinstance(t, dict)]
    reply = await ga_ai.answer(q, context, body.exam, history, label)
    cited = set(re.findall(r"\[(S\d+)\]", reply))
    return {"reply": reply, "sources": [s for s in sources if s["id"] in cited] or sources[:8],
            "coverage": coverage, "scopeLabel": label}


@router.post("/ai/mcq")
async def ai_mcq(body: McqBody, user=Depends(require_ai_enabled)):
    uid = user["id"]
    if not ga_ai.allow(uid):
        raise HTTPException(429, "Too many requests — wait a minute and try again.")
    if body.fromText.strip():
        # MCQs from an AI answer: that answer is the context; its citations
        # still point at the original pages.
        context = body.fromText.strip()
        sources = [s for s in body.fromSources if isinstance(s, dict) and s.get("id")][:40]
        if sources:
            context += "\n\nSOURCES:\n" + "\n".join(f"[{s['id']}] {s.get('label', '')} · page {s.get('page')}" for s in sources)
    else:
        pdfs, _ = await _scope_pdfs(uid, body.scope)
        context, sources, _cov = await ga_ai.retrieve(uid, pdfs, body.topic or "important current affairs", body.exam,
                                                ga_ai.MCQ_BUDGET, spread=not body.topic,
                                                highlights_only=body.scope.kind == "highlights",
                                                highlight_filter=_hl_filter(body.scope),
                                                part=min(body.part, body.parts - 1), parts=body.parts)
        if not context:
            raise HTTPException(422, _no_content(pdfs, body.scope.kind == "highlights"))
    qs = await ga_ai.mcqs(context, body.exam, body.count, body.avoid, {s["id"] for s in sources})
    if not qs:
        raise HTTPException(502, "The AI didn't return usable questions — try again.")
    by_id = {s["id"]: s for s in sources}
    for q in qs:
        q["sourceRef"] = by_id.get(q["source"]) if q.get("source") else None
    return {"questions": qs}


class SaveBody(BaseModel):
    question: str = Field(max_length=1500)
    answer: str = Field(max_length=20000)
    sources: list[dict] = []
    exam: str = ""
    scopeLabel: str = ""
    kind: str = "answer"     # answer | mcq
    mcqs: list[dict] = []


@router.get("/ai/saved")
async def list_saved(skip: int = 0, limit: int = Query(default=20, le=100), user=Depends(current_user)):
    f = {"userId": user["id"]}
    total = await col_ga_ai_saved().count_documents(f)
    docs = await col_ga_ai_saved().find(f).sort("createdAt", -1).skip(skip).limit(limit).to_list(limit)
    return {"items": [_out(d) for d in docs], "total": total, "hasMore": skip + len(docs) < total}


@router.post("/ai/saved")
async def save_answer(body: SaveBody, user=Depends(current_user)):
    doc = {**body.model_dump(), "userId": user["id"], "createdAt": _now()}
    doc["sources"] = doc["sources"][:40]
    doc["mcqs"] = doc["mcqs"][:40]
    r = await col_ga_ai_saved().insert_one(doc)
    doc["_id"] = r.inserted_id
    return _out(doc)


@router.delete("/ai/saved/{sid}")
async def delete_saved(sid: str, user=Depends(current_user)):
    r = await col_ga_ai_saved().delete_one({"_id": _oid(sid), "userId": user["id"]})
    if not r.deleted_count:
        raise HTTPException(404, "Not found")
    return {"ok": True}
