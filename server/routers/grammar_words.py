"""Grammar Words Manager — a personal, permanent vocabulary database.

Every word is its own document in `grammar_words`, owned by one user
(`userId`). Duplicates are prevented case-insensitively by a unique index on
(userId, wordKey), where wordKey is the lowercased, whitespace-collapsed word —
so "Abundant", "abundant " and "ABUNDANT" all collide, for one user only.

Search runs server-side against `searchText`, a lowercased concatenation of
word / meaning / example / synonyms / antonyms kept in sync on every write.
Every whitespace-separated term of the query must appear somewhere in it
(substring match), so both "Benevolent" and "kind and generous" find
Benevolent, and partial input like "benev" or "generou" works too.

Dates: `dateAdded` is the IST calendar day (YYYY-MM-DD) the word was added —
same day boundary the Work Board uses — and drives the Today / This Week /
This Month stats. createdAt/updatedAt are exact UTC timestamps.
"""
import csv
import io
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, ValidationError, field_validator
from pymongo.errors import DuplicateKeyError

from db_mongo import col_grammar_words, now, oid
from deps import current_user

router = APIRouter()

IST = timezone(timedelta(hours=5, minutes=30))

MAX_WORD = 100
MAX_MEANING = 2000
MAX_EXAMPLE = 2000
MAX_NOTES = 5000
MAX_LIST_ITEMS = 50
MAX_LIST_ITEM_LEN = 100
MAX_BULK = 500          # items per /bulk request — the client chunks larger imports
MAX_DUP_CHECK = 5000

PARTS_OF_SPEECH = [
    "noun", "pronoun", "verb", "adjective", "adverb", "preposition",
    "conjunction", "interjection", "determiner", "article", "phrasal verb",
    "idiom", "phrase", "other",
]
# Common dictionary abbreviations → canonical value. Mirrored in the client's
# utils/grammarParse.js so the preview shows the same result the server saves.
POS_ALIASES = {
    "n": "noun", "nn": "noun", "pron": "pronoun", "v": "verb", "vb": "verb",
    "adj": "adjective", "a": "adjective", "adv": "adverb", "prep": "preposition",
    "conj": "conjunction", "interj": "interjection", "int": "interjection",
    "excl": "interjection", "det": "determiner", "art": "article",
    "phr v": "phrasal verb", "phrasal": "phrasal verb", "phr": "phrase",
}


def ist_today() -> str:
    return datetime.now(IST).strftime("%Y-%m-%d")


def _clean(s: str | None) -> str:
    """Trim and collapse internal runs of spaces/tabs (keeps line breaks)."""
    if not s:
        return ""
    lines = [re.sub(r"[ \t ]+", " ", ln).strip() for ln in str(s).replace("\r\n", "\n").split("\n")]
    return "\n".join(lines).strip()


def word_key(word: str) -> str:
    return re.sub(r"\s+", " ", word or "").strip().lower()


def normalize_pos(value: str | None) -> str:
    v = (value or "").strip().lower().rstrip(".").strip()
    v = re.sub(r"\s+", " ", v.replace(".", " ")).strip()
    if not v:
        return ""
    if v in PARTS_OF_SPEECH:
        return v
    if v in POS_ALIASES:
        return POS_ALIASES[v]
    if v.endswith("s") and v[:-1] in PARTS_OF_SPEECH:  # "nouns"
        return v[:-1]
    raise ValueError(f"Unknown part of speech '{value}'")


def split_list(value) -> list[str]:
    """Synonyms/antonyms arrive as a list or as 'a, b; c | d' text."""
    if value is None:
        return []
    items = value if isinstance(value, list) else re.split(r"[,;|\n]", str(value))
    out, seen = [], set()
    for it in items:
        t = re.sub(r"\s+", " ", str(it)).strip()
        if not t:
            continue
        if len(t) > MAX_LIST_ITEM_LEN:
            raise ValueError(f"'{t[:30]}…' is longer than {MAX_LIST_ITEM_LEN} characters")
        if t.lower() not in seen:
            seen.add(t.lower())
            out.append(t)
    if len(out) > MAX_LIST_ITEMS:
        raise ValueError(f"At most {MAX_LIST_ITEMS} items allowed")
    return out


class WordIn(BaseModel):
    word: str
    meaning: str
    partOfSpeech: str = ""
    example: str = ""
    synonyms: list[str] | str | None = None
    antonyms: list[str] | str | None = None
    notes: str = ""
    # Only honoured on import (so a CSV exported from here restores its
    # original dates); single-word adds always get today's date.
    dateAdded: str | None = None

    @field_validator("word")
    @classmethod
    def _word(cls, v):
        v = re.sub(r"\s+", " ", v or "").strip()
        if not v:
            raise ValueError("Word is required")
        if len(v) > MAX_WORD:
            raise ValueError(f"Word must be at most {MAX_WORD} characters")
        return v

    @field_validator("meaning")
    @classmethod
    def _meaning(cls, v):
        v = _clean(v)
        if not v:
            raise ValueError("Meaning is required")
        if len(v) > MAX_MEANING:
            raise ValueError(f"Meaning must be at most {MAX_MEANING} characters")
        return v

    @field_validator("example")
    @classmethod
    def _example(cls, v):
        v = _clean(v)
        if len(v) > MAX_EXAMPLE:
            raise ValueError(f"Example must be at most {MAX_EXAMPLE} characters")
        return v

    @field_validator("notes")
    @classmethod
    def _notes(cls, v):
        v = _clean(v)
        if len(v) > MAX_NOTES:
            raise ValueError(f"Notes must be at most {MAX_NOTES} characters")
        return v

    @field_validator("partOfSpeech")
    @classmethod
    def _pos(cls, v):
        return normalize_pos(v)

    @field_validator("synonyms", "antonyms")
    @classmethod
    def _lists(cls, v):
        return split_list(v)

    @field_validator("dateAdded")
    @classmethod
    def _date(cls, v):
        if not v or not str(v).strip():
            return None
        v = str(v).strip()[:10]
        try:
            d = datetime.strptime(v, "%Y-%m-%d").date()
        except ValueError:
            raise ValueError("dateAdded must be YYYY-MM-DD")
        if v > ist_today():
            raise ValueError("dateAdded cannot be in the future")
        return d.isoformat()


def _search_text(d: dict) -> str:
    parts = [
        d.get("word", ""), d.get("meaning", ""), d.get("example", ""),
        " ".join(d.get("synonyms", [])), " ".join(d.get("antonyms", [])),
    ]
    return re.sub(r"\s+", " ", " ␟ ".join(parts)).lower()


def _fields(w: WordIn) -> dict:
    data = {
        "word": w.word,
        "wordKey": word_key(w.word),
        "meaning": w.meaning,
        "partOfSpeech": w.partOfSpeech or "",
        "example": w.example or "",
        "synonyms": w.synonyms or [],
        "antonyms": w.antonyms or [],
        "notes": w.notes or "",
    }
    data["searchText"] = _search_text(data)
    return data


def _fmt(doc: dict) -> dict:
    def iso(x):
        return x.isoformat() if isinstance(x, datetime) else x
    return {
        "id": str(doc["_id"]),
        "word": doc["word"],
        "meaning": doc.get("meaning", ""),
        "partOfSpeech": doc.get("partOfSpeech", ""),
        "example": doc.get("example", ""),
        "synonyms": doc.get("synonyms", []),
        "antonyms": doc.get("antonyms", []),
        "notes": doc.get("notes", ""),
        "dateAdded": doc.get("dateAdded"),
        "createdAt": iso(doc.get("createdAt")),
        "updatedAt": iso(doc.get("updatedAt")),
    }


def _first_error(e: ValidationError) -> str:
    err = e.errors()[0]
    field = ".".join(str(p) for p in err.get("loc", []) if p != "__root__")
    msg = str(err.get("msg", "Invalid value")).removeprefix("Value error, ")
    return f"{field}: {msg}" if field and field.lower() not in msg.lower() else msg


async def _get_owned(word_id: str, user: dict) -> dict:
    try:
        _id = oid(word_id)
    except ValueError:
        raise HTTPException(404, "Word not found")
    doc = await col_grammar_words().find_one({"_id": _id, "userId": user["id"]})
    if not doc:
        raise HTTPException(404, "Word not found")
    return doc


# ── Meta / stats ──────────────────────────────────────────────────────────────

@router.get("/meta")
async def meta(user=Depends(current_user)):
    return {"partsOfSpeech": PARTS_OF_SPEECH, "aliases": POS_ALIASES, "today": ist_today()}


@router.get("/stats")
async def stats(user=Depends(current_user)):
    today_dt = datetime.now(IST).date()
    today = today_dt.isoformat()
    week_start = (today_dt - timedelta(days=today_dt.weekday())).isoformat()   # Monday
    month_start = today_dt.replace(day=1).isoformat()
    res = await col_grammar_words().aggregate([
        {"$match": {"userId": user["id"]}},
        {"$group": {
            "_id": None,
            "total": {"$sum": 1},
            "today": {"$sum": {"$cond": [{"$eq": ["$dateAdded", today]}, 1, 0]}},
            "week": {"$sum": {"$cond": [{"$gte": ["$dateAdded", week_start]}, 1, 0]}},
            "month": {"$sum": {"$cond": [{"$gte": ["$dateAdded", month_start]}, 1, 0]}},
        }},
    ]).to_list(1)
    r = res[0] if res else {}
    return {
        "total": r.get("total", 0), "today": r.get("today", 0),
        "week": r.get("week", 0), "month": r.get("month", 0),
        "weekStart": week_start, "monthStart": month_start, "todayDate": today,
    }


# ── Look up a word's meanings (dictionary + AI) ──────────────────────────────
#
# Must stay above GET /{word_id}, or "lookup" would be taken as a word id.
#
# Two sources, asked at the same time:
#  * dictionaryapi.dev — free, no key; precise dictionary senses, but often
#    only one or two and few synonyms.
#  * Groq — 4-5 simple, exam-style meanings (how the word is used in bank-exam
#    reading comprehension), each with an example, synonyms and antonyms.
# AI options come first; dictionary senses that add something follow.

DICT_URL = "https://api.dictionaryapi.dev/api/v2/entries/en/"
LOOKUP_WORD_RE = re.compile(r"^[A-Za-z][A-Za-z '\-]{0,59}$")
LOOKUP_DAILY_LIMIT = 300            # per user — only the AI half costs anything
_lookup_cache: dict[str, dict] = {}  # word -> result; small LRU via dict order
_lookup_usage: dict[str, tuple[str, int]] = {}  # userId -> (IST day, count)


def _safe_pos(value) -> str:
    """normalize_pos for outside data: "adverb (informal)" → "adverb", unknown → ""."""
    v = _clean(str(value or "")).lower()
    for cand in (v, re.sub(r"\(.*?\)", "", v).strip(), v.split(" ")[0] if v else ""):
        try:
            return normalize_pos(cand)
        except ValueError:
            continue
    return ""


def _clip_list(v, n=6) -> list[str]:
    out = []
    for x in v if isinstance(v, list) else []:
        x = _clean(str(x))[:MAX_LIST_ITEM_LEN]
        if x and x.lower() not in (o.lower() for o in out):
            out.append(x)
    return out[:n]


async def _dictionary_senses(word: str) -> list[dict]:
    import httpx
    try:
        async with httpx.AsyncClient(timeout=8) as c:
            r = await c.get(DICT_URL + word)
        if r.status_code != 200:
            return []
        data = r.json()
    except Exception:
        return []
    out = []
    for entry in data if isinstance(data, list) else []:
        for m in entry.get("meanings", []):
            pos = _safe_pos(m.get("partOfSpeech"))
            for d in m.get("definitions", [])[:3]:
                meaning = _clean(d.get("definition", ""))
                if not meaning:
                    continue
                out.append({
                    "source": "dictionary",
                    "partOfSpeech": pos,
                    "meaning": meaning[:MAX_MEANING],
                    "example": _clean(d.get("example") or "")[:MAX_EXAMPLE],
                    "synonyms": _clip_list((d.get("synonyms") or []) + (m.get("synonyms") or [])),
                    "antonyms": _clip_list((d.get("antonyms") or []) + (m.get("antonyms") or [])),
                })
    return out[:6]


async def _ai_senses(word: str) -> tuple[list[dict], str, dict | None]:
    from utils.ai import _groq_call, _extract_object, GROQ_API_KEY
    if not GROQ_API_KEY:
        return [], "", None
    prompt = (
        f'English word or phrase: "{word}"\n'
        "You are helping an Indian bank-exam aspirant (SBI PO, IBPS PO: reading comprehension, cloze test, "
        "vocabulary). Explain the word exactly as typed (eroding = slowly wearing away…, not 'to erode').\n"
        "1. summary: ONE plain-English line a student remembers, like a good search-engine answer "
        "(e.g. eroding → \"slowly wearing away, damaging, or weakening something over time\"), with its Hindi meaning "
        "in Devanagari, two short examples (one literal, one figurative/everyday if the word has both) and 5 common synonyms.\n"
        "2. options: its 4-5 most useful DISTINCT senses, simplest and most common first, each in simple English "
        "(max 18 words), with a Hindi meaning, one natural example sentence using the word as typed, 3-5 synonyms, 0-3 antonyms.\n"
        'Return ONLY JSON: {"baseForm": "erode", "summary": {"partOfSpeech": "verb", "meaning": "...", "hindi": "...", '
        '"examples": ["...", "..."], "synonyms": ["..."], "antonyms": ["..."]}, "options": [{"partOfSpeech": "verb", '
        '"meaning": "...", "hindi": "...", "example": "...", "synonyms": ["..."], "antonyms": ["..."]}]}\n'
        'If it is not a real English word: {"baseForm": "", "summary": null, "options": [], "didYouMean": "closest real word"}.'
    )
    obj = None
    for attempt in range(2):  # one retry: a transient rate limit or a malformed reply
        try:
            r = await _groq_call({
                "messages": [
                    {"role": "system", "content": "You are a precise English dictionary for exam preparation. Output only raw JSON."},
                    {"role": "user", "content": prompt},
                ],
                "temperature": 0.3,
            })
            obj = _extract_object(r.json()["choices"][0]["message"]["content"])
            break
        except Exception as e:
            print(f"[grammar lookup] AI attempt {attempt + 1} failed for {word!r}: {e}")
    if not obj:
        return [], "", None
    out = []
    for o in obj.get("options", [])[:6]:
        if not isinstance(o, dict):
            continue
        meaning = _clean(str(o.get("meaning", "")))
        if not meaning:
            continue
        out.append({
            "source": "ai",
            "partOfSpeech": _safe_pos(o.get("partOfSpeech")),
            "meaning": meaning[:MAX_MEANING],
            "example": _clean(str(o.get("example") or ""))[:MAX_EXAMPLE],
            "hindi": _clean(str(o.get("hindi") or ""))[:300],
            "synonyms": _clip_list(o.get("synonyms")),
            "antonyms": _clip_list(o.get("antonyms")),
        })
    summary = None
    sm = obj.get("summary")
    if isinstance(sm, dict) and _clean(str(sm.get("meaning", ""))):
        examples = [_clean(str(x))[:MAX_EXAMPLE] for x in (sm.get("examples") or []) if _clean(str(x))][:3]
        summary = {
            "source": "summary",
            "partOfSpeech": _safe_pos(sm.get("partOfSpeech")),
            "meaning": _clean(str(sm["meaning"]))[:MAX_MEANING],
            "hindi": _clean(str(sm.get("hindi") or ""))[:300],
            "example": "\n".join(examples),
            "examples": examples,
            "synonyms": _clip_list(sm.get("synonyms"), 8),
            "antonyms": _clip_list(sm.get("antonyms")),
        }
    hint = _clean(str(obj.get("baseForm") or obj.get("didYouMean") or ""))[:MAX_WORD]
    return out, hint, summary


def _same_sense(a: str, b: str) -> bool:
    wa, wb = set(re.findall(r"[a-z]+", a.lower())), set(re.findall(r"[a-z]+", b.lower()))
    return bool(wa and wb) and len(wa & wb) / min(len(wa), len(wb)) > 0.7


@router.get("/lookup")
async def lookup(word: str = Query(..., min_length=1, max_length=60), user=Depends(current_user)):
    import asyncio
    w = re.sub(r"\s+", " ", word).strip()
    if not LOOKUP_WORD_RE.match(w):
        raise HTTPException(422, "Type a single English word or short phrase (letters only).")
    key = w.lower()

    existing = await col_grammar_words().find_one({"userId": user["id"], "wordKey": word_key(w)}, {"word": 1})
    already = {"id": str(existing["_id"]), "word": existing["word"]} if existing else None

    if key in _lookup_cache:
        _lookup_cache[key] = _lookup_cache.pop(key)  # mark as recently used
        return {**_lookup_cache[key], "alreadySaved": already}

    day = ist_today()
    used_day, used = _lookup_usage.get(user["id"], (day, 0))
    if used_day != day:
        used = 0
    if used >= LOOKUP_DAILY_LIMIT:
        raise HTTPException(429, f"You've looked up {LOOKUP_DAILY_LIMIT} words today — try again tomorrow.")
    _lookup_usage[user["id"]] = (day, used + 1)

    (ai, hint, summary), dic = await asyncio.gather(_ai_senses(w), _dictionary_senses(w))
    options = list(ai)
    for d in dic:
        if len(options) >= 7:
            break
        if not any(_same_sense(d["meaning"], o["meaning"]) for o in options):
            options.append(d)

    result = {"word": w, "baseForm": hint if hint.lower() != key else "", "summary": summary, "options": options}
    if options or summary:
        _lookup_cache[key] = result
        while len(_lookup_cache) > 500:
            _lookup_cache.pop(next(iter(_lookup_cache)))
    return {**result, "alreadySaved": already}


# ── List + search ─────────────────────────────────────────────────────────────

SORTS = {
    "newest": [("dateAdded", -1), ("createdAt", -1)],
    "oldest": [("dateAdded", 1), ("createdAt", 1)],
    "az": [("wordKey", 1)],
    "za": [("wordKey", -1)],
}


def _search_terms(q: str) -> list[str]:
    terms = [t for t in re.split(r"\s+", (q or "").strip().lower()) if t]
    return terms[:10]


@router.get("")
async def list_words(
    q: str = Query("", max_length=200),
    sort: Literal["newest", "oldest", "az", "za"] = "newest",
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=100),
    user=Depends(current_user),
):
    match: dict = {"userId": user["id"]}
    terms = _search_terms(q)
    if terms:
        match["$and"] = [{"searchText": {"$regex": re.escape(t)}} for t in terms]

    sort_spec = dict(SORTS[sort])
    pipeline: list[dict] = [{"$match": match}]
    if terms:
        # Relevance boost so typing a word shows that word first: exact word
        # match > word starts with query > query inside the word > elsewhere.
        phrase = " ".join(terms)
        pipeline.append({"$addFields": {"_score": {"$switch": {
            "branches": [
                {"case": {"$eq": ["$wordKey", phrase]}, "then": 3},
                {"case": {"$regexMatch": {"input": "$wordKey", "regex": "^" + re.escape(phrase)}}, "then": 2},
                {"case": {"$regexMatch": {"input": "$wordKey", "regex": re.escape(phrase)}}, "then": 1},
            ],
            "default": 0,
        }}}})
        sort_spec = {"_score": -1, **sort_spec}
    sort_spec["_id"] = sort_spec.get("_id", -1)  # stable paging tiebreaker

    pipeline.append({"$facet": {
        "items": [{"$sort": sort_spec}, {"$skip": (page - 1) * limit}, {"$limit": limit}],
        "total": [{"$count": "n"}],
    }})
    res = (await col_grammar_words().aggregate(pipeline).to_list(1))[0]
    total = res["total"][0]["n"] if res["total"] else 0
    return {
        "items": [_fmt(d) for d in res["items"]],
        "total": total,
        "page": page,
        "limit": limit,
        "pages": max(1, -(-total // limit)),
    }


# ── Export ────────────────────────────────────────────────────────────────────

CSV_COLUMNS = ["word", "meaning", "part_of_speech", "example", "synonyms", "antonyms", "notes", "date_added"]


@router.get("/export")
async def export_csv(user=Depends(current_user)):
    cursor = col_grammar_words().find({"userId": user["id"]}).sort([("wordKey", 1)])

    async def gen():
        buf = io.StringIO()
        writer = csv.writer(buf)
        buf.write("﻿")  # BOM so Excel opens non-ASCII text correctly
        writer.writerow(CSV_COLUMNS)
        async for d in cursor:
            writer.writerow([
                d["word"], d.get("meaning", ""), d.get("partOfSpeech", ""), d.get("example", ""),
                ", ".join(d.get("synonyms", [])), ", ".join(d.get("antonyms", [])),
                d.get("notes", ""), d.get("dateAdded", ""),
            ])
            if buf.tell() > 64_000:
                yield buf.getvalue()
                buf.seek(0)
                buf.truncate(0)
        yield buf.getvalue()

    filename = f"grammar-words-{ist_today()}.csv"
    return StreamingResponse(
        gen(), media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ── Duplicate check (used by CSV / bulk-paste previews) ──────────────────────

class DupCheckBody(BaseModel):
    words: list[str] = Field(default_factory=list, max_length=MAX_DUP_CHECK)


@router.post("/check-duplicates")
async def check_duplicates(body: DupCheckBody, user=Depends(current_user)):
    keys = list({word_key(w) for w in body.words if word_key(w)})
    existing = {}
    if keys:
        async for d in col_grammar_words().find(
            {"userId": user["id"], "wordKey": {"$in": keys}},
            {"word": 1, "wordKey": 1, "meaning": 1},
        ):
            existing[d["wordKey"]] = {"id": str(d["_id"]), "word": d["word"], "meaning": d.get("meaning", "")}
    return {"existing": existing}


# ── Bulk import (CSV + paste) ─────────────────────────────────────────────────

class BulkBody(BaseModel):
    items: list[Any] = Field(..., max_length=MAX_BULK)
    onDuplicate: Literal["skip", "update"] = "skip"


def _merge_update(existing: dict, incoming: dict) -> dict:
    """'Update existing' fills in / replaces with whatever the import row
    actually provides — an empty cell never wipes out saved data."""
    merged = {k: existing.get(k) for k in ("word", "meaning", "partOfSpeech", "example", "synonyms", "antonyms", "notes")}
    for k, v in incoming.items():
        # The saved spelling/casing of the word itself is kept — it already
        # matches case-insensitively, and an all-lowercase CSV shouldn't
        # silently rewrite "Benevolent" to "benevolent".
        if k in ("word", "wordKey", "searchText"):
            continue
        if v not in ("", None, []):
            merged[k] = v
    merged["wordKey"] = existing["wordKey"]
    merged["searchText"] = _search_text(merged)
    return merged


@router.post("/bulk")
async def bulk_import(body: BulkBody, user=Depends(current_user)):
    """Saves each item as its own document and reports a per-item outcome, so
    one bad row never sinks the batch. Items are processed in order, so a
    word repeated within the same batch is treated as a duplicate of the
    first occurrence."""
    col = col_grammar_words()
    results = []
    counts = {"inserted": 0, "updated": 0, "skipped": 0, "failed": 0}
    today = ist_today()

    for idx, raw in enumerate(body.items):
        if not isinstance(raw, dict):
            counts["failed"] += 1
            results.append({"index": idx, "status": "failed", "error": "Malformed row"})
            continue
        try:
            w = WordIn(**{k: v for k, v in raw.items() if k in WordIn.model_fields})
        except ValidationError as e:
            counts["failed"] += 1
            results.append({"index": idx, "status": "failed", "error": _first_error(e), "word": str(raw.get("word", ""))[:MAX_WORD]})
            continue

        fields = _fields(w)
        existing = await col.find_one({"userId": user["id"], "wordKey": fields["wordKey"]})
        if existing:
            if body.onDuplicate == "skip":
                counts["skipped"] += 1
                results.append({"index": idx, "status": "skipped", "id": str(existing["_id"]), "word": w.word, "error": "Already exists"})
                continue
            merged = _merge_update(existing, fields)
            merged["updatedAt"] = now()
            await col.update_one({"_id": existing["_id"]}, {"$set": merged})
            counts["updated"] += 1
            results.append({"index": idx, "status": "updated", "id": str(existing["_id"]), "word": w.word})
            continue

        ts = now()
        doc = {**fields, "userId": user["id"], "dateAdded": w.dateAdded or today, "createdAt": ts, "updatedAt": ts}
        try:
            r = await col.insert_one(doc)
        except DuplicateKeyError:
            # Lost a race with a concurrent save of the same word.
            counts["skipped"] += 1
            results.append({"index": idx, "status": "skipped", "word": w.word, "error": "Already exists"})
            continue
        counts["inserted"] += 1
        results.append({"index": idx, "status": "inserted", "id": str(r.inserted_id), "word": w.word})

    return {"counts": counts, "results": results}


# ── Single-word CRUD ──────────────────────────────────────────────────────────

@router.post("")
async def create_word(body: WordIn, user=Depends(current_user)):
    fields = _fields(body)
    existing = await col_grammar_words().find_one({"userId": user["id"], "wordKey": fields["wordKey"]}, {"word": 1})
    if existing:
        raise HTTPException(409, f"“{existing['word']}” is already in your vocabulary")
    ts = now()
    doc = {**fields, "userId": user["id"], "dateAdded": ist_today(), "createdAt": ts, "updatedAt": ts}
    try:
        r = await col_grammar_words().insert_one(doc)
    except DuplicateKeyError:
        raise HTTPException(409, f"“{body.word}” is already in your vocabulary")
    doc["_id"] = r.inserted_id
    return _fmt(doc)


@router.get("/{word_id}")
async def get_word(word_id: str, user=Depends(current_user)):
    return _fmt(await _get_owned(word_id, user))


@router.patch("/{word_id}")
async def update_word(word_id: str, body: WordIn, user=Depends(current_user)):
    doc = await _get_owned(word_id, user)
    fields = _fields(body)
    if fields["wordKey"] != doc["wordKey"]:
        clash = await col_grammar_words().find_one({"userId": user["id"], "wordKey": fields["wordKey"]}, {"word": 1})
        if clash:
            raise HTTPException(409, f"“{clash['word']}” is already in your vocabulary")
    fields["updatedAt"] = now()
    try:
        await col_grammar_words().update_one({"_id": doc["_id"]}, {"$set": fields})
    except DuplicateKeyError:
        raise HTTPException(409, f"“{body.word}” is already in your vocabulary")
    return _fmt({**doc, **fields})


@router.delete("/{word_id}")
async def delete_word(word_id: str, user=Depends(current_user)):
    doc = await _get_owned(word_id, user)
    await col_grammar_words().delete_one({"_id": doc["_id"]})
    return {"message": "Deleted"}
