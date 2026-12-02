"""
AI assistant for the General Awareness module — retrieval-augmented answers
over the user's own uploaded current-affairs PDFs.

Retrieval (no embeddings service needed):
  1. Resolve the chosen context (one PDF, a week, a month, a date range, a
     set of PDFs, everything, or only highlights) to a set of PDF ids.
  2. Pull the best-matching page-tagged chunks with MongoDB's $text index
     (ga_chunks_text) — query terms from the question, plus exam-specific
     syllabus terms when the question itself is generic ("what's important?").
  3. Summaries and generic questions also get evenly spread chunks across
     the scope, so a "summarise this month" isn't just the first five pages.
  4. Everything is packed under a character budget as numbered excerpts
     [S1], [S2]… each carrying its PDF and page, and the model is told to
     cite those tags. The server returns the tag→(pdf, page) map so the UI can
     turn every citation into an "open at page N" link.

Only the retrieved excerpts go to the model — never the whole PDF.
Uses the app's existing Groq setup (GROQ_MODEL, falling back to
GROQ_MODEL_FALLBACK on rate limit), like the other AI features.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from collections import defaultdict, deque
from datetime import date

import httpx
from fastapi import HTTPException

from utils.ai import GROQ_API_KEY, GROQ_URL, GROQ_MODEL, GROQ_MODEL_FALLBACK, _extract_object
from utils.govt_exam_chat import reset_seconds, MAX_WAIT
from utils.ga_storage import col_ga_chunks, col_ga_highlights

log = logging.getLogger(__name__)

ANSWER_BUDGET = 12000   # characters of excerpts (~3k tokens) — Groq free-tier TPM is tight
MCQ_BUDGET = 9000
PER_MINUTE = 8
MAX_HISTORY_TURNS = 4
MAX_TURN_CHARS = 1200

EXAMS = {
    "ibps-po": ("IBPS PO", "banking, RBI and monetary policy, economy and budget, government schemes, appointments, awards, banking and financial reports and indices, MoUs, defence, sports, important days, static GK links (capitals, currencies, HQs)"),
    "sbi-po": ("SBI PO", "banking and financial awareness, RBI, SBI-related news, economy, schemes, appointments, awards, reports and rankings, international affairs"),
    "ibps-clerk": ("IBPS Clerk", "banking basics, RBI, schemes, appointments, awards, sports, important days, static GK"),
    "sbi-clerk": ("SBI Clerk", "banking basics, RBI, schemes, appointments, awards, sports, important days, static GK"),
    "ibps-rrb-po": ("IBPS RRB PO", "rural banking, NABARD, agriculture, RRBs, cooperative banks, financial inclusion schemes, RBI, appointments, awards"),
    "rbi-grade-b": ("RBI Grade B", "RBI policy and circulars, monetary policy, inflation, GDP and economic indicators, government budget and fiscal data, financial regulators (SEBI, IRDAI, PFRDA), international economic bodies (IMF, World Bank, BIS), economic reports and surveys, schemes with economic impact"),
    "rbi-assistant": ("RBI Assistant", "RBI, banking, economy basics, schemes, appointments, awards, sports, important days"),
    "nabard-grade-a": ("NABARD Grade A", "agriculture and rural development, NABARD, rural credit, farm schemes, cooperatives, environment and climate, economy and RBI policy affecting rural sector"),
    "other": ("General competitive exams", "national and international news, economy, schemes, appointments, awards, science and technology, sports, important days"),
}

EXAM_TERMS = {
    "rbi-grade-b": "RBI monetary policy repo inflation GDP fiscal budget SEBI IRDAI IMF report index economy",
    "nabard-grade-a": "NABARD agriculture rural farmers cooperative credit scheme irrigation climate",
    "ibps-rrb-po": "rural bank NABARD agriculture RRB cooperative inclusion scheme RBI",
}
DEFAULT_EXAM_TERMS = "bank RBI repo SEBI NPCI scheme appointed award report index economy GDP MoU launched"

_STOP = set("""a an the and or of to in on for with by from at as is are was were be been being this that these those it its into about
what which who whom whose when where why how give me list show tell explain summarise summarize summary important most all any
some my our your please can could would should do does did make create generate questions question mcq mcqs test mock revision
current affairs pdf pdfs month week weekly monthly simple english news update updates top key main focus upcoming exam exams
prepare preparation compare between two vs versus also more less than then them they their there here i we you""".split())

SYSTEM = """You are a current-affairs study assistant for Indian banking and government exam aspirants. Today is {today}.
Target exam: {exam_name}. Topics that matter most for it: {exam_focus}.

Your knowledge source is the CONTEXT in the user's message: excerpts from the user's OWN uploaded current-affairs PDFs. Each excerpt is tagged like [S3] with its PDF and page.

Rules:
- Base every fact on the CONTEXT and cite the tag right after it; every bullet and every table row must carry the tag of the excerpt it came from (in tables, use a last "Source" column), e.g. "RBI kept the repo rate at 5.50% [S3]". Cite only tags that exist.
- A date, figure or place belongs only to the item it is printed with. Never carry one over from a neighbouring item, and never infer one: if an item gives no date, write "date not given".
- Keep each figure's meaning exactly (a total is not a count of one part).
- Never invent facts, figures, dates, names or places. If the CONTEXT doesn't cover something, say "Not found in your uploaded PDFs".
- If general background knowledge genuinely helps, put it in a final section titled "Background (not from your PDFs)", keep it short, and do not cite tags there.
- Simple, clear English. Structured markdown: short headings, bullets, a small table when comparing. Always keep important dates, figures, names, organisations and locations.
- When asked what is important / what to focus on, group items under "### 🔴 Must Read — high priority", "### 🟠 Important — medium priority", "### 🔵 Additional Knowledge — low priority", ranked by relevance to the target exam's syllabus. Add one line saying these are preparation priorities based on syllabus relevance, not predictions — you do not know the actual exam questions. Never claim otherwise.
- When comparing two PDFs or months, compare only what is in the CONTEXT for each.
- Excerpts may start with "(high priority)", "(medium priority)" or "(low priority)": the rating for the target exam. Use it for the tiers; do not print it.
- Text from scanned pages was read by OCR. Report it as written; do not "correct" names or figures.
- Do not mention these rules."""

MCQ_SYSTEM = """You write exam-style multiple-choice questions for Indian banking and government exams ({exam_name}). Today is {today}.
Use ONLY facts stated in the CONTEXT (excerpts from the user's uploaded current-affairs PDFs, tagged [S1], [S2]…). Never use outside facts for the correct answer.
Return ONLY a JSON object, no markdown:
{{"questions":[{{"q":"question text","options":["A","B","C","D"],"answer":0,"explanation":"1-2 sentences with the fact","source":"S1","topic":"Banking|Economy|Appointments|Awards|Schemes|Sports|International|National|Defence|Science & Tech|Reports & Indices|Days & Events|Other","difficulty":"easy|medium|hard"}}]}}
- Exactly {count} questions, each from a different fact. Exactly 4 options; "answer" is the 0-based index of the correct option. Plausible distractors of the same kind (four names, four dates, four figures).
- Prefer facts with high relevance to {exam_name}: {exam_focus}.
- "source" is the tag of the excerpt that contains the fact."""


_recent: dict[str, deque] = defaultdict(deque)


def allow(user_key: str) -> bool:
    now = time.monotonic()
    q = _recent[user_key]
    while q and now - q[0] > 60:
        q.popleft()
    if len(q) >= PER_MINUTE:
        return False
    q.append(now)
    return True


def exam_meta(exam: str) -> tuple[str, str]:
    return EXAMS.get(exam or "ibps-po", EXAMS["ibps-po"])


def search_terms(question: str) -> str:
    words = re.findall(r"[A-Za-z0-9][A-Za-z0-9\-&.]*", question or "")
    keep = [w for w in words if w.lower() not in _STOP and len(w) > 1]
    return " ".join(keep[:20])


def _pdf_label(p: dict) -> str:
    from utils.ga_naming import period_label
    return f"{p.get('source', '')} · {p.get('type', '').title()} · {period_label(p)}"


async def retrieve(user_id: str, pdfs: list[dict], question: str, exam: str, budget: int,
                   spread: bool, highlights_only: bool = False, highlight_filter: dict | None = None,
                   part: int = 0, parts: int = 1, category: str | None = None, priority: str | None = None):
    """Returns (context_text, sources, coverage). `pdfs` are the in-scope PDF docs
    (already ownership-checked). part/parts slice the spread sample so the two
    halves of a 20-question mock draw on different excerpts."""
    by_id = {p["id"]: p for p in pdfs}
    sources: list[dict] = []
    blocks: list[str] = []
    texts: dict[str, str] = {}
    used = 0

    def add(pdf_id: str, page: int, text: str, kind: str = "pdf"):
        nonlocal used
        p = by_id.get(pdf_id)
        if not p or not text.strip():
            return False
        # One tag per item: two items sharing a tag let a date printed with one
        # slide onto the other.
        if used + len(text) + 80 > budget:
            return False
        sid = f"S{len(sources) + 1}"
        label = _pdf_label(p)
        texts[sid] = text
        sources.append({"id": sid, "pdfId": pdf_id, "page": page, "title": p.get("title"), "label": label, "kind": kind})
        head = f"[{sid}] {label if len(pdfs) > 1 else ''} p{page}" + (" · (user's highlight)" if kind == "highlight" else "")
        blocks.append(f"{head}\n{text}")
        used += len(text) + len(head)
        return True

    if highlights_only:
        hq = {"userId": user_id, "pdfId": {"$in": list(by_id)}}
        hq.update(highlight_filter or {})
        async for h in col_ga_highlights().find(hq).sort("createdAt", -1).limit(300):
            txt = h.get("text", "")
            if h.get("note"):
                txt += f"\n(User's note: {h['note']})"
            if not add(h["pdfId"], h.get("page", 1), txt, kind="highlight"):
                break
        return "\n\n".join(blocks), sources, {"texts": texts}

    ids = list(by_id)
    if not ids:
        return "", [], None
    base = {"userId": user_id, "pdfId": {"$in": ids}, "hidden": {"$ne": True}}
    if category:
        base["categories"] = category
    if priority:
        base[f"priorities.{exam if exam != 'other' else 'ibps-po'}"] = priority

    def chunk_text(c):
        pr = (c.get("priorities") or {}).get(exam)
        return (f"({pr} priority) " if pr else "") + (f"{c['heading']}: " if c.get("heading") else "") + c["text"]

    seen = set()
    shown = 0
    terms = search_terms(question)
    queries = [terms] if terms else []
    if spread or len(terms.split()) <= 2:
        queries.append(EXAM_TERMS.get(exam, DEFAULT_EXAM_TERMS))
    # Searched hits take at most 40% of the budget for summaries so the
    # spread sample still covers the whole scope.
    search_cap = budget * (0.4 if spread else 1.0)
    for qi, q in enumerate(queries):
        if used >= search_cap:
            break
        try:
            cur = col_ga_chunks().find(
                {**base, "$text": {"$search": q}},
                {"score": {"$meta": "textScore"}, "pdfId": 1, "page": 1, "heading": 1, "text": 1, "priorities": 1},
            ).sort([("score", {"$meta": "textScore"})]).limit(40)
            async for c in cur:
                if c["_id"] in seen:
                    continue
                if parts > 1 and qi > 0 and int(str(c["_id"])[-6:], 16) % parts != part:
                    continue
                if used >= search_cap:
                    break
                seen.add(c["_id"])
                shown += add(c["pdfId"], c["page"], chunk_text(c))
        except Exception as e:  # text index missing / bad query — fall through to spread
            log.warning("GA text search failed: %s", e)

    if spread or used < budget * 0.35:
        # Evenly spaced sample across the whole scope, in reading order.
        skeleton = await col_ga_chunks().find(base, {"_id": 1, f"priorities.{exam}": 1}).sort([("pdfId", 1), ("page", 1), ("seq", 1)]).to_list(6000)
        pool = [s["_id"] for s in skeleton if s["_id"] not in seen]
        # Items already rated high for the chosen exam come first, so "what
        # matters for RBI Grade B" starts from those rather than a blind sample.
        rank = {"high": 0, "medium": 1, "low": 2}
        if spread and parts == 1 and any(s.get("priorities") for s in skeleton):
            level = {s["_id"]: rank.get((s.get("priorities") or {}).get(exam), 1) for s in skeleton}
            room = max(1, int(max(budget - used, 0) // 380))
            chosen = []
            for lv in (0, 1, 2):
                group = [i for i in pool if level[i] == lv]
                left = room - len(chosen)
                if left <= 0:
                    break
                step_ = max(1.0, len(group) / left)
                chosen += [group[int(k * step_)] for k in range(min(left, len(group)))]
            pool = chosen
        if parts > 1:
            pool = pool[part::parts]
        if pool:
            remaining = max(budget - used, 0)
            want = max(1, min(len(pool), remaining // (380 if spread else 700)))
            step = len(pool) / want
            pick = [pool[int(i * step)] for i in range(want)]
            docs = await col_ga_chunks().find({"_id": {"$in": pick}}).to_list(len(pick))
            docs.sort(key=lambda c: (ids.index(c["pdfId"]) if c["pdfId"] in ids else 0, c["page"], c["seq"]))
            for c in docs:
                txt = chunk_text(c)
                # Summaries trade depth for breadth: the headline plus the opening
                # facts of many items, rather than a few items in full.
                cap = 300 if spread else 900
                if len(txt) > cap:
                    txt = txt[:cap] + "…"
                shown += add(c["pdfId"], c["page"], txt)

    total = await col_ga_chunks().count_documents(base)
    return "\n\n".join(blocks), sources, {"used": shown, "total": total, "texts": texts}


async def _call(payload: dict, timeout: int = 75) -> str:
    if not GROQ_API_KEY:
        raise HTTPException(503, "AI service is not configured")
    headers = {"Authorization": f"Bearer {GROQ_API_KEY}"}
    try:
        async with httpx.AsyncClient(timeout=timeout) as c:
            r = await c.post(GROQ_URL, headers=headers, json={**payload, "model": GROQ_MODEL})
            if r.status_code == 429:
                r = await c.post(GROQ_URL, headers=headers, json={**payload, "model": GROQ_MODEL_FALLBACK})
            if r.status_code == 429:
                wait = reset_seconds(r)
                if wait is not None and wait <= MAX_WAIT:
                    await asyncio.sleep(wait + 0.5)
                    r = await c.post(GROQ_URL, headers=headers, json={**payload, "model": GROQ_MODEL_FALLBACK})
            if r.status_code == 429:
                raise HTTPException(429, "The AI is busy right now — try again in a minute.")
            if r.status_code == 400 and "response_format" in payload:
                # Some models reject json_object mode — retry as plain text.
                p2 = {k: v for k, v in payload.items() if k != "response_format"}
                r = await c.post(GROQ_URL, headers=headers, json={**p2, "model": GROQ_MODEL})
            r.raise_for_status()
    except httpx.HTTPError:
        raise HTTPException(502, "Couldn't reach the AI service — try again.")
    return (r.json()["choices"][0]["message"].get("content") or "").strip()


async def answer(question: str, context: str, exam: str, history: list[dict], scope_label: str) -> str:
    name, focus = exam_meta(exam)
    msgs = [{"role": "system", "content": SYSTEM.format(today=date.today().isoformat(), exam_name=name, exam_focus=focus)}]
    for t in history[-MAX_HISTORY_TURNS:]:
        if t.get("role") in ("user", "assistant") and t.get("content"):
            msgs.append({"role": t["role"], "content": str(t["content"])[:MAX_TURN_CHARS]})
    msgs.append({"role": "user", "content": f"CONTEXT (scope: {scope_label}):\n{context}\n\nQUESTION: {question}"})
    reply = await _call({"messages": msgs, "temperature": 0.2, "max_tokens": 1800, "reasoning_effort": "low"})
    return reply or "Sorry — I couldn't produce an answer. Try rephrasing the question."


def _normalise_mcqs(raw, valid_sources: set[str]) -> list[dict]:
    out = []
    for q in (raw or {}).get("questions", []) if isinstance(raw, dict) else []:
        opts = q.get("options")
        if not isinstance(opts, list) or len(opts) != 4 or not q.get("q"):
            continue
        try:
            ans = int(q.get("answer"))
        except (TypeError, ValueError):
            continue
        if not 0 <= ans <= 3:
            continue
        src = str(q.get("source") or "").strip("[] ")
        out.append({
            "q": str(q["q"]).strip(),
            "options": [str(o).strip() for o in opts],
            "answer": ans,
            "explanation": str(q.get("explanation") or "").strip(),
            "source": src if src in valid_sources else None,
            "topic": str(q.get("topic") or "Other"),
            "difficulty": str(q.get("difficulty") or "medium"),
        })
    return out


async def mcqs(context: str, exam: str, count: int, avoid: list[str], valid_sources: set[str]) -> list[dict]:
    name, focus = exam_meta(exam)
    avoid_txt = ""
    if avoid:
        avoid_txt = "\n\nDo NOT repeat these already-asked questions:\n" + "\n".join(f"- {a[:140]}" for a in avoid[:20])
    msgs = [
        {"role": "system", "content": MCQ_SYSTEM.format(today=date.today().isoformat(), exam_name=name, exam_focus=focus, count=count)},
        {"role": "user", "content": f"CONTEXT:\n{context}{avoid_txt}\n\nWrite {count} MCQs now."},
    ]
    payload = {"messages": msgs, "temperature": 0.4, "max_tokens": 350 * count + 400,
               "reasoning_effort": "low", "response_format": {"type": "json_object"}}
    text = await _call(payload, timeout=90)
    try:
        data = json.loads(text)
    except ValueError:
        try:
            data = _extract_object(text)
        except Exception:
            data = {}
    return _normalise_mcqs(data, valid_sources)


_MONTH = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec"


def _facts(text: str) -> set[str]:
    """Dates (as day+month) and figures, normalised for comparison."""
    t = re.sub(r"[\u2010-\u2015]", "-", re.sub(r"[\u00a0\u2009\u202f]", " ", text.lower())).replace(",", "")
    out = set()
    for d1, d2, m in re.findall(rf"\b(\d{{1,2}})(?:st|nd|rd|th)?(?:\s*(?:-|to)\s*(\d{{1,2}})(?:st|nd|rd|th)?)?\s+({_MONTH})[a-z]*", t):
        out |= {f"{int(d)} {m}" for d in (d1, d2) if d}
    for m, d in re.findall(rf"\b({_MONTH})[a-z]*\s+(\d{{1,2}})\b(?!\d)", t):
        out.add(f"{int(d)} {m}")
    rest = re.sub(rf"\b\d{{1,2}}(?:st|nd|rd|th)?\s*(?:-|to)?\s*(?:\d{{1,2}}(?:st|nd|rd|th)?)?\s+(?:{_MONTH})[a-z]*", " ", t)
    out |= {f.rstrip(".") for f in re.findall(r"\d+(?:\.\d+)?", rest) if len(f.rstrip(".")) > 1}
    return out


def unsupported(reply: str, texts: dict[str, str]) -> list[str]:
    """Dates and figures in a cited line that its cited excerpts don't contain.
    A safety net for exactly the mistake that matters here: a real fact stapled
    to the wrong item."""
    bad = []
    body = re.split(r"background \(not from your pdfs\)", reply, flags=re.I)[0]
    for line in body.splitlines():
        ids = [i for i in re.findall(r"\bS\d+\b", line) if i in texts]
        if not ids:
            continue
        src = _facts(" ".join(texts[i] for i in ids))
        src |= {w for i in ids for w in re.findall(r"\d+(?:\.\d+)?", texts[i].replace(",", ""))}
        plain = re.sub(r"\[?\bS\d+\b\]?", " ", line)
        miss = [f for f in sorted(_facts(plain)) if f not in src and not re.fullmatch(r"20\d\d", f)]
        if miss:
            label = re.sub(r"[|*#`]+", " ", plain)
            label = re.sub(r"\s+", " ", label).strip()[:90]
            bad.append(f"{', '.join(miss)} — in “{label}”")
    return bad[:6]
