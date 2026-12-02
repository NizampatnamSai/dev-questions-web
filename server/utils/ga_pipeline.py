"""
Background processing of an uploaded General Awareness PDF.

  uploaded -> checking -> native_text -> ocr -> images -> categorizing
           -> indexing -> ai_context -> completed      (or waiting / failed)

Everything is stored per page (ga_pages) and every stage skips pages it has
already finished, so a restart or a retry continues where it stopped and no
page is OCR'd twice. A page's text is searchable as soon as that page is read.

A lease on the PDF record stops two servers (or two clicks) processing the same
PDF at once. When the AI provider's budget runs out the job parks itself as
"waiting" and continues later.
"""
from __future__ import annotations

import asyncio
import io
import logging
import os
import re
import uuid
from datetime import datetime, timedelta, timezone

import pypdfium2 as pdfium
from bson import ObjectId
from pymongo import ReturnDocument, UpdateOne

from utils import ga_extract, ga_ocr, ga_records
from utils.ga_naming import period_label
from utils.ga_storage import (col_ga_chunks, col_ga_images, col_ga_pages, col_ga_pdfs, col_ga_records, ga_bucket)

log = logging.getLogger(__name__)

PIPELINE_VERSION = 2
THUMB_WIDTH = 300
VISION_WIDTH = 1190
TESS_WIDTH = 2080
LEASE = timedelta(minutes=10)
ACTIVE = ["uploaded", "checking", "native_text", "ocr", "images", "categorizing", "indexing", "ai_context", "waiting"]

_me = uuid.uuid4().hex
_tasks: set[asyncio.Task] = set()
_running: set[str] = set()
_again: set[str] = set()
_slots = asyncio.Semaphore(int(os.getenv("GA_EXTRACT_CONCURRENCY", "1")))


class Superseded(Exception):
    """The PDF was deleted, replaced, or taken over by another worker."""


def _now():
    return datetime.now(timezone.utc)


def queue(pdf_id: str, delay: float = 0):
    async def run():
        if delay:
            await asyncio.sleep(delay)
        if pdf_id in _running:
            _again.add(pdf_id)      # e.g. the file was replaced mid-run
            return
        _running.add(pdf_id)
        try:
            async with _slots:
                await _run(pdf_id)
        finally:
            _running.discard(pdf_id)
            if pdf_id in _again:
                _again.discard(pdf_id)
                queue(pdf_id)
    t = asyncio.create_task(run())
    _tasks.add(t)
    t.add_done_callback(_tasks.discard)


async def resume_pending():
    """Continue jobs cut off by a restart, and pick up PDFs that the earlier
    version gave up on as "scanned - no text"."""
    q = {"$or": [{"processingStatus": {"$in": ACTIVE}},
                 {"processingStatus": {"$exists": False}, "extractedTextStatus": {"$in": ["pending", "processing", "no_text"]}}]}
    async for d in col_ga_pdfs().find(q, {"_id": 1, "leaseUntil": 1}):
        left = ((d.get("leaseUntil") or _now()) - _now()).total_seconds()
        queue(str(d["_id"]), max(0, left))


async def delete_extracted(pdf_id: str, records: bool = True):
    """Drop everything derived from the file. `records=False` keeps nothing
    else either - it only exists for callers that re-label."""
    await col_ga_chunks().delete_many({"pdfId": pdf_id})
    if records:
        await col_ga_records().delete_many({"pdfId": pdf_id})
    thumbs = [p["thumbId"] async for p in col_ga_pages().find({"pdfId": pdf_id}, {"thumbId": 1}) if p.get("thumbId")]
    await col_ga_pages().delete_many({"pdfId": pdf_id})
    imgs = await col_ga_images().find({"pdfId": pdf_id}, {"fileId": 1}).to_list(1000)
    await col_ga_images().delete_many({"pdfId": pdf_id})
    for fid in thumbs + [i["fileId"] for i in imgs]:
        # Identical images are stored once per user and shared.
        if not await col_ga_images().find_one({"fileId": fid}, {"_id": 1}):
            try:
                await ga_bucket().delete(fid)
            except Exception:
                pass


class _Job:
    def __init__(self, doc, raw):
        self.doc, self.raw, self.id = doc, raw, str(doc["_id"])
        self.uid, self.file_id = doc["userId"], doc["fileId"]
        self.key = {"pdfId": self.id}

    async def stage(self, status: str, done: int = 0, total: int = 0, **extra):
        """Record progress and renew the lease; stops the job if this PDF is no
        longer ours to process."""
        r = await col_ga_pdfs().update_one(
            {"_id": self.doc["_id"], "fileId": self.file_id, "leaseOwner": _me},
            {"$set": {"processingStatus": status, "progress": {"done": done, "total": total},
                      "leaseUntil": _now() + LEASE, **extra}})
        if not r.matched_count:
            raise Superseded()


async def _run(pdf_id: str):
    pdfs = col_ga_pdfs()
    doc = await pdfs.find_one_and_update(
        {"_id": ObjectId(pdf_id), "$or": [{"leaseUntil": {"$exists": False}}, {"leaseUntil": None},
                                          {"leaseUntil": {"$lt": _now()}}, {"leaseOwner": _me}]},
        {"$set": {"leaseOwner": _me, "leaseUntil": _now() + LEASE, "processingStatus": "checking",
                  "processingError": None, "extractError": None, "progress": {"done": 0, "total": 0}}},
        return_document=ReturnDocument.AFTER)
    if not doc:
        return
    job = None
    try:
        raw = await (await ga_bucket().open_download_stream(doc["fileId"])).read()
        job = _Job(doc, raw)
        await _check(job)
        await _read_pages(job)
        await _images(job)
        await _categorise(job)
        await _index(job)
        await _finish(job)
    except Superseded:
        # Replaced or deleted mid-run: remove anything written for a PDF that
        # no longer exists. A replacement clears and re-queues itself.
        if not await pdfs.find_one({"_id": doc["_id"]}, {"_id": 1}):
            await delete_extracted(pdf_id)
    except ga_ocr.CapacityError as e:
        wait = min(max(e.retry_after, 60), 3600)
        await pdfs.update_one({"_id": doc["_id"], "leaseOwner": _me}, {"$set": {
            "processingStatus": "waiting", "leaseUntil": None,
            "processingError": f"AI capacity reached - continuing automatically in about {max(1, round(wait / 60))} min. Finished pages are kept."}})
        queue(pdf_id, wait)
    except Exception as e:
        log.exception("GA processing failed for %s", pdf_id)
        await pdfs.update_one({"_id": doc["_id"], "leaseOwner": _me}, {"$set": {
            "processingStatus": "failed", "leaseUntil": None, "imageExtractionStatus": "failed" if not doc.get("imageCount") else "done",
            "extractedTextStatus": "done" if await col_ga_chunks().find_one({"pdfId": pdf_id}, {"_id": 1}) else "failed",
            "processingError": f"Processing stopped: {str(e)[:180]}", "extractError": f"Processing stopped: {str(e)[:180]}"}})


# ── 1. checking + 2. native text ──────────────────────────────────────────────

async def _check(job: _Job):
    def scan():
        pdf = pdfium.PdfDocument(job.raw)
        try:
            return [ga_ocr.inspect_page(pdf, i) for i in range(len(pdf))]
        finally:
            pdf.close()
    have = {p["page"] async for p in col_ga_pages().find(job.key, {"page": 1})}
    n = job.doc.get("pageCount") or 0
    if n and len(have) == n:
        return
    info = await asyncio.to_thread(scan)
    await job.stage("native_text", 0, len(info), pageCount=len(info), extractedTextStatus="processing",
                    imageExtractionStatus="pending")
    for i, p in enumerate(info, 1):
        if i in have:
            continue
        kind = "blank" if p["blank"] else "ocr" if p["needsOcr"] else "native"
        await col_ga_pages().update_one({**job.key, "page": i}, {"$setOnInsert": {
            "userId": job.uid, "method": kind, "width": p["w"], "height": p["h"],
            "nativeText": p["text"], "text": p["text"] if kind == "native" else "",
            "ocrStatus": "pending" if kind == "ocr" else "not_needed", "ocrConfidence": None,
            "textStatus": "pending" if kind != "blank" else "done", "labelStatus": "pending",
            "lines": [], "isPromo": False, "createdAt": _now()}}, upsert=True)


# ── 2/3. read every page: native text or OCR, then index it ───────────────────

async def _read_pages(job: _Job):
    total = await col_ga_pages().count_documents(job.key)
    todo = await col_ga_pages().find({**job.key, "textStatus": {"$in": ["pending", "failed"]}}).sort("page", 1).to_list(5000)
    ocr_total = await col_ga_pages().count_documents({**job.key, "method": "ocr"})
    methods = await col_ga_pages().distinct("method", job.key)
    kinds = {m for m in methods if m != "blank"}
    await job.stage("native_text", total - len(todo), total,
                    extractionMethod="mixed" if len(kinds) > 1 else next(iter(kinds), "native"), ocrPages=ocr_total)
    errors = []
    for p in [q for q in todo if q["method"] == "native"]:
        await _store_text(job, p, p["nativeText"], structured=False, tess="", engine="native")
        await job.stage("native_text", p["page"], total)
    scanned = [q for q in todo if q["method"] == "ocr"]
    done = ocr_total - len(scanned)
    for p in scanned:
        await job.stage("ocr", done, ocr_total)
        try:
            await _ocr_page(job, p)
        except (ga_ocr.CapacityError, Superseded):
            raise
        except Exception as e:
            log.warning("OCR failed for %s page %s: %s", job.id, p["page"], e)
            errors.append(p["page"])
            await col_ga_pages().update_one({"_id": p["_id"]}, {"$set": {"ocrStatus": "failed", "textStatus": "failed", "error": str(e)[:200]}})
        done += 1
        await job.stage("ocr", done, ocr_total)
    if errors and len(errors) == len(todo):
        raise RuntimeError(f"OCR failed on page{'s' if len(errors) > 1 else ''} {', '.join(map(str, errors[:12]))} - use Retry OCR.")


async def _ocr_page(job: _Job, p: dict):
    tess = {"text": "", "confidence": None, "lines": []}
    if ga_ocr.tesseract_available():
        try:
            tess = await asyncio.to_thread(lambda: ga_ocr.tesseract_page(ga_ocr.render(job.raw, p["page"], TESS_WIDTH)))
        except Exception as e:
            log.warning("Tesseract failed for %s page %s: %s", job.id, p["page"], e)
    img = await asyncio.to_thread(lambda: ga_ocr.jpeg(ga_ocr.render(job.raw, p["page"], VISION_WIDTH)))
    try:
        v = await ga_ocr.vision_page(img)
        text, promo, engine = v["text"], v["promo"], "vision+tesseract" if tess["lines"] else "vision"
    except RuntimeError as e:
        if len(tess["text"].strip()) < 40:
            if tess["confidence"] is not None and "returned no text" in str(e):
                text, promo, engine = "", False, "none"      # a picture with nothing to read
            else:
                raise
        else:
            text, promo, engine = tess["text"], False, "tesseract"
    await _store_text(job, p, text, structured=engine.startswith("vision"), tess=tess["text"], engine=engine, promo=promo, extra={
        "lines": tess["lines"], "ocrConfidence": tess["confidence"],
        "ocrAgreement": ga_ocr.agreement(text, tess["text"]) if engine == "vision+tesseract" else None,
        "ocrStatus": "done"})


async def _store_text(job: _Job, p: dict, text: str, structured: bool, tess: str, engine: str, promo: bool = False, extra: dict | None = None):
    extra = extra or {}
    segs = [] if promo else ga_records.segment_page(text, p["page"], structured)
    lines = extra.get("lines", [])
    period = {"source": job.doc["source"], "sourceName": job.doc.get("sourceName", ""), "type": job.doc["type"],
              "year": job.doc["year"], "month": job.doc["month"], "startDate": job.doc["startDate"],
              "endDate": job.doc["endDate"], "periodLabel": job.doc["periodLabel"], "pdfTitle": job.doc["title"]}
    chunks, recs = [], []
    for i, s in enumerate(segs):
        base = {"userId": job.uid, "pdfId": job.id, "page": p["page"], "seq": i}
        head = " - ".join(x for x in (s["section"], s["heading"]) if x)[:200]
        chunks.append({**base, "heading": head, "text": s["text"]})
        rects = ga_ocr.locate(s["text"], lines) if lines else []
        check = []
        if engine == "vision+tesseract":
            check = ga_ocr.unverified_figures(s["text"], tess)
        r = {**base, **period, "title": ga_records.headline(s), "heading": s["heading"], "description": s["text"], "section": s["section"],
             "itemNo": s.get("no"), "category": None, "categories": ga_records.implied_categories(s), "importance": None, "priorities": {}, "eventDate": "", "names": [],
             "organizations": [], "locations": [], "figures": [], "rects": rects, "engine": engine,
             "ocrConfidence": extra.get("ocrConfidence"), "ocrAgreement": ga_ocr.agreement(s["text"], tess) if tess else None,
             "verifyFigures": check, "verifyNames": [], "labelled": False, "manual": {}, "hidden": False, "createdAt": _now()}
        r["searchText"] = ga_records.search_text(r)
        recs.append(r)
    # Replace this page's rows together, so a retried page never doubles up.
    scope = {**job.key, "page": p["page"]}
    await col_ga_chunks().delete_many(scope)
    await col_ga_records().delete_many(scope)
    if chunks:
        await col_ga_chunks().insert_many(chunks)
        await col_ga_records().insert_many(recs)
    await col_ga_pages().update_one({"_id": p["_id"]}, {"$set": {
        "text": text, "engine": engine, "isPromo": promo, "textStatus": "done", "error": None,
        "labelStatus": "pending" if recs else "done", "tessText": tess, **extra}})


# ── 4. images + page thumbnails ───────────────────────────────────────────────

async def _images(job: _Job):
    total = await col_ga_pages().count_documents(job.key)
    missing = [p["page"] async for p in col_ga_pages().find({**job.key, "thumbId": {"$exists": False}}, {"page": 1}).sort("page", 1)]
    await job.stage("images", total - len(missing), total)

    def thumbs(batch):
        pdf = pdfium.PdfDocument(job.raw)
        try:
            out = []
            for n in batch:
                page = pdf[n - 1]
                im = page.render(scale=THUMB_WIDTH / max(1.0, page.get_width())).to_pil().convert("RGB")
                out.append((n, ga_ocr.jpeg(im, 72)))
                page.close()
            return out
        finally:
            pdf.close()
    for i in range(0, len(missing), 10):
        for n, data in await asyncio.to_thread(thumbs, missing[i:i + 10]):
            fid = await ga_bucket().upload_from_stream(f"thumb-{n}.jpg", data, metadata={"userId": job.uid, "kind": "thumb", "contentType": "image/jpeg"})
            await col_ga_pages().update_one({**job.key, "page": n}, {"$set": {"thumbId": fid}})
        await job.stage("images", min(total, total - len(missing) + i + 10), total)

    if job.doc.get("imagesFor") == str(job.file_id):
        return
    old = await col_ga_images().count_documents(job.key)
    if not old:
        res = await asyncio.to_thread(ga_extract.extract, job.raw, True)
        for im in res.images:
            existing = await col_ga_images().find_one({"userId": job.uid, "sha256": im.sha256}, {"fileId": 1})
            fid = existing["fileId"] if existing else await ga_bucket().upload_from_stream(
                f"p{im.page}.{'jpg' if im.content_type == 'image/jpeg' else 'png'}", im.data,
                metadata={"userId": job.uid, "kind": "image", "contentType": im.content_type})
            await col_ga_images().insert_one({
                "userId": job.uid, "pdfId": job.id, "page": im.page, "fileId": fid, "contentType": im.content_type,
                "width": im.width, "height": im.height, "bytes": len(im.data), "sha256": im.sha256, "createdAt": _now()})
    n = await col_ga_images().count_documents(job.key)
    await job.stage("images", total, total, imageExtractionStatus="done", imageCount=n, imagesFor=str(job.file_id))


# ── 5. categorise ─────────────────────────────────────────────────────────────

async def _categorise(job: _Job):
    q = {**job.key, "labelled": False}
    total = await col_ga_records().count_documents(job.key)
    todo = await col_ga_records().find(q).sort([("page", 1), ("seq", 1)]).to_list(20000)
    await job.stage("categorizing", total - len(todo), total, extractedTextStatus="done" if total else "no_text")
    period = period_label(job.doc)
    failed = 0
    for i in range(0, len(todo), ga_records.BATCH):
        batch = todo[i:i + ga_records.BATCH]
        segs = [{"section": r["section"], "heading": r.get("heading") or "", "text": r["description"]} for r in batch]
        try:
            labels = await ga_records.classify(segs, period)
        except RuntimeError as e:
            log.warning("GA labelling failed for %s: %s", job.id, e)
            failed += len(batch)
            if i == 0 and len(batch) == len(todo[:ga_records.BATCH]) and "error 4" in str(e):
                raise
            continue
        tess = {}
        for r, s, lab in zip(batch, segs, labels):
            if not lab:
                failed += 1
                continue
            if r["page"] not in tess:
                pg = await col_ga_pages().find_one({**job.key, "page": r["page"]}, {"tessText": 1})
                tess[r["page"]] = set(ga_ocr.tokens((pg or {}).get("tessText") or ""))
            seen = tess[r["page"]]
            # A name the second engine read differently is worth checking on
            # the page (e.g. Bijji / Biji).
            odd = [n for n in lab["names"] if seen and r["engine"] == "vision+tesseract"
                   and any(t not in seen for t in re.findall(r"[a-z]{4,}", n.lower()))]
            upd = {k: lab[k] for k in ("title", "eventDate", "names", "organizations", "locations", "figures", "isFinance", "isRural", "importance")}
            upd.update(labelled=True, verifyNames=odd, hidden=bool(lab["ad"]))
            man = r.get("manual") or {}
            upd["category"] = r["category"] if man.get("category") else lab["category"]
            upd["categories"] = list(dict.fromkeys([upd["category"], *lab["categories"]]))
            upd["priorities"] = {**lab["priorities"], **(man.get("priorities") or {})}
            upd["searchText"] = ga_records.search_text({**r, **upd})
            await col_ga_records().update_one({"_id": r["_id"]}, {"$set": upd})
        await job.stage("categorizing", min(total, total - len(todo) + i + len(batch)), total)
    job.unlabelled = failed


# ── 6. search index + 7. AI context ───────────────────────────────────────────

async def _index(job: _Job):
    await job.stage("indexing")
    total = await col_ga_records().count_documents({**job.key, "hidden": {"$ne": True}})
    await job.stage("indexing", total, total, topicCount=total)
    await job.stage("ai_context", 0, total)
    await tag_chunks(job.key)
    await job.stage("ai_context", total, total)


async def tag_chunks(key: dict):
    """Copy each record's labels onto its text chunk, which is what search and
    the AI assistant retrieve; advertisement items drop out of retrieval."""
    ops = []
    async for r in col_ga_records().find(key):
        match = {"pdfId": r["pdfId"], "page": r["page"], "seq": r["seq"]}
        head = " - ".join(x for x in (r.get("category") or r.get("section"), r["title"]) if x)[:240]
        ops.append(UpdateOne(match, {"$set": {"heading": head, "category": r.get("category"), "categories": r.get("categories") or [], "priorities": r.get("priorities") or {},
                                              "recordId": str(r["_id"]), "hidden": bool(r.get("hidden"))}}))
    for i in range(0, len(ops), 500):
        await col_ga_chunks().bulk_write(ops[i:i + 500], ordered=False)


async def _finish(job: _Job):
    pages = await col_ga_pages().find(job.key, {"page": 1, "textStatus": 1, "isPromo": 1, "ocrConfidence": 1, "text": 1, "engine": 1}).to_list(5000)
    bad = sorted(p["page"] for p in pages if p["textStatus"] == "failed")
    promo = sorted(p["page"] for p in pages if p.get("isPromo"))
    conf = [p["ocrConfidence"] for p in pages if p.get("ocrConfidence") and not p.get("isPromo")]
    has_text = bool(await col_ga_chunks().find_one(job.key, {"_id": 1}))
    unl = await col_ga_records().count_documents({**job.key, "labelled": False})
    note = []
    if bad:
        note.append(f"OCR failed on page{'s' if len(bad) > 1 else ''} {', '.join(map(str, bad[:12]))} - use Retry OCR.")
    weak = sorted(p["page"] for p in pages if p.get("engine") == "tesseract")
    if weak:
        note.append(f"Page{'s' if len(weak) > 1 else ''} {', '.join(map(str, weak[:12]))} read with backup OCR, which can misread the rupee sign - Retry OCR for a better reading.")
    if unl:
        note.append(f"{unl} item{'s' if unl > 1 else ''} could not be categorised - use Retry categorising.")
    if not has_text:
        note.append("No readable text was found in this PDF.")
    await job.stage("completed", len(pages), len(pages), leaseUntil=None, pipelineVersion=PIPELINE_VERSION,
                    extractedTextStatus="done" if has_text else "no_text", failedPages=bad, promoPages=promo,
                    ocrConfidence=round(sum(conf) / len(conf)) if conf else None,
                    textChars=sum(len(p.get("text") or "") for p in pages), processedAt=_now(),
                    processingError=" ".join(note) or None, extractError=" ".join(note) or None)
