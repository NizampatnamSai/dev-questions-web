"""
Turns a page's text into individual current-affairs records.

The split into items is deterministic (item numbers, headings, paragraphs), and
each record's description is the page's own text, verbatim. The model only
labels those items - category, entities, date, per-exam priority - so it cannot
change what the PDF says; names and figures it returns that are not in the
item's text are dropped.
"""
from __future__ import annotations

import json
import os
import re

from utils.ai import GROQ_MODEL, _extract_object
from utils.ga_extract import chunk_page
from utils.ga_ocr import CapacityError, groq_chat

# The larger model: on real pages the smaller one gave every item the same
# priorities. Override with GA_CLASSIFY_MODEL.
CLASSIFY_MODEL = os.getenv("GA_CLASSIFY_MODEL", GROQ_MODEL)
BATCH = 8

CATEGORIES = ["National Affairs", "International Affairs", "State Affairs", "Banking & Economy", "RBI Updates",
              "Business & Corporate Affairs", "Appointments", "Awards & Honours", "Government Schemes",
              "Important Reports & Indexes", "Defence", "Science & Technology", "Sports", "Books & Authors",
              "Important Days & Anniversaries", "Summits & Conferences", "Environment & Ecology",
              "Other Important News"]
EXAM_ORDER = ["ibps-po", "sbi-po", "ibps-clerk", "sbi-clerk", "ibps-rrb-po", "rbi-grade-b", "rbi-assistant", "nabard-grade-a"]
PRIORITY = {"H": "high", "M": "medium", "L": "low"}
PRIORITIES = list(PRIORITY.values())

_ITEM = re.compile(r"^\**\s*(\d{1,3})\s*[.):\-–]?\**\s+(?=\S)")
_MASTHEAD = re.compile(r"one.?liner|current affairs|^\(?\s*\d{1,2}\s*(st|nd|rd|th)?\s*(to|-|–)|adda\s*247|oliveboard|unicorn", re.I)


def _plain(s: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[*_`#]+", "", s)).strip()


def _strip_masthead(t: str) -> str:
    """Page titles ("Weekly Current Affairs Oneliner (16th to 22nd ...)") are not
    sections - but a section name printed on the same line is kept."""
    if not _MASTHEAD.search(t):
        return t
    t = re.sub(r"\([^)]*\d{4}[^)]*\)", " ", t)
    t = re.sub(r"(weekly|monthly|daily)?\s*current affairs( one.?liners?)?|one.?liners?|adda\s*247|oliveboard|unicorn", " ", t, flags=re.I)
    t = re.sub(r"\b\d{1,2}\s*(st|nd|rd|th)?\s*(to|-|–)\s*\d{1,2}\s*(st|nd|rd|th)?\s+\w+\s+\d{4}", " ", t, flags=re.I)
    return re.sub(r"^[\s|:·\-–—]+|[\s|:·\-–—]+$", "", re.sub(r"\s+", " ", t)).strip()


def segment_markdown(text: str) -> list[dict]:
    """[{section, heading, text}] from the vision transcription."""
    out, section, heading, buf = [], "", "", []

    def flush():
        nonlocal buf, heading
        body = _plain(" ".join(buf))
        if body or heading:
            if len(body) >= 25 or (body and _ITEM.match(body)):
                m = _ITEM.match(body)
                out.append({"section": section, "heading": heading, "text": body[m.end():] if m else body,
                            "no": int(m.group(1)) if m else None})
            elif out and body and out[-1]["section"] == section:
                out[-1]["text"] += " " + body
        buf, heading = [], ""

    for raw in text.splitlines():
        ln = raw.strip()
        if not ln:
            # A blank line ends an item unless only its number has been seen.
            if buf and len(_plain(" ".join(buf))) > 30:
                flush()
            continue
        if ln.startswith("Figure:"):
            buf.append(ln)
            continue
        if ln.startswith("#"):
            flush()
            t = _strip_masthead(_plain(ln))
            if t:
                if len(ln) - len(ln.lstrip("#")) >= 3:
                    heading = t
                else:
                    section = t
            continue
        if ln.startswith("|"):
            if not re.fullmatch(r"[|\s:\-]+", ln):
                buf.append(ln)
            continue
        plain = _plain(ln)
        if not out and not buf and not section and len(plain) <= 45 and not _ITEM.match(ln) and not plain.endswith((".", ",")) and plain[:1].isupper():
            section = _strip_masthead(plain)      # section title the model left unmarked
            continue
        if _ITEM.match(ln) or re.match(r"^[-•▪]\s+\S", ln):
            flush()
        lab = re.fullmatch(r"(\**\s*\d{1,3}\s*[.):]?\**)\s+\**([^.*:]{2,40})\**:?", ln)
        if lab:                                    # "16. **Kerala**" - item label on its own line
            buf.append(f"{lab.group(1)} {lab.group(2).strip()}:")
            continue
        buf.append(re.sub(r"^[-•▪]\s+", "", ln))
    flush()
    return [s for s in out if not (_MASTHEAD.search(s["text"]) and len(s["text"]) < 70)]


def segment_page(text: str, page_no: int, structured: bool) -> list[dict]:
    if structured:
        segs = segment_markdown(text)
        if segs:
            final = []
            for s in segs:                       # very long passages stay retrievable
                for piece in _split(s["text"]):
                    final.append({**s, "text": piece})
            return final
    return [{"section": "", "heading": c["heading"], "text": c["text"]} for c in chunk_page(page_no, text)]


def _split(text: str, cap: int = 1400) -> list[str]:
    from utils.ga_extract import _split_long
    return _split_long(text) if len(text) > cap else [text]


_LIGHT = {"Sports", "Books & Authors", "Awards & Honours", "Important Days & Anniversaries", "State Affairs"}
_FIN = {"Banking & Economy", "RBI Updates"}


def exam_priorities(category: str, importance: str, finance: bool, rural: bool) -> dict:
    """Per-exam priority: the item's own importance, adjusted by what each
    exam's syllabus weighs. Plain rules, so the same item always ranks the same
    way and a priority can be explained."""
    lv = PRIORITIES.index(importance)          # 0 high, 1 medium, 2 low
    up, down = (lambda n: max(0, n - 1)), (lambda n: min(2, n + 1))
    core = category in _FIN or finance
    out = {"ibps-po": 0 if category in _FIN and lv < 2 else lv, "sbi-po": 0 if category in _FIN and lv < 2 else lv}
    # Clerk papers ask the factual kind: sports, days, books, awards count more.
    clerk = up(lv) if category in {"Sports", "Important Days & Anniversaries", "Books & Authors"} and lv == 2 else lv
    out["ibps-clerk"] = out["sbi-clerk"] = out["rbi-assistant"] = clerk
    out["ibps-rrb-po"] = up(lv) if rural or category == "Government Schemes" else lv
    # RBI Grade B / NABARD Grade A: policy, economy and development, not trivia.
    out["rbi-grade-b"] = up(lv) if core or category == "Important Reports & Indexes" else down(lv) if category in _LIGHT else lv
    out["nabard-grade-a"] = up(lv) if rural or category == "Environment & Ecology" else down(lv) if category in _LIGHT else lv
    return {e: PRIORITIES[out[e]] for e in EXAM_ORDER}


def search_text(r: dict) -> str:
    # Exam ids stay out of this: "rbi-grade-b" would match every search for RBI.
    return " ".join(str(x) for x in [r.get("title"), r.get("description"), *r.get("categories", []), r.get("section"),
                                     *r.get("names", []), *r.get("organizations", []), *r.get("locations", []),
                                     *r.get("figures", []), r.get("eventDate")] if x)


SYSTEM = """You label current-affairs items for Indian banking-exam aspirants. The items come from a PDF covering {period}.
Return ONLY JSON: {{"items":[{{"i":0,"c":4,"c2":0,"d":"YYYY-MM-DD","n":[],"o":[],"l":[],"r":"M","e":false,"a":false,"ad":false}}]}} with exactly one entry per item, in order.
c: category number, chosen from what the item is ABOUT (its printed section is only a hint):
{cats}
c2: a second category number if the item clearly belongs to two (an award for a scheme, a state scheme, a defence deal by a company), else 0.
Use RBI Updates when RBI itself acts; Government Schemes for a named scheme/yojana/mission; Appointments for someone taking/getting a post; Awards & Honours for prizes.
d: date of the event if the item states one (year from the period when missing), else "".
n: people. o: organisations. l: places. Copy each exactly from the item; empty list if none.
r: importance for a banking exam (IBPS/SBI PO), judged item by item - "H" must read, "M" important, "L" additional. About a third or fewer of typical items are H.
  H: RBI, monetary policy, banks, regulators, inflation/GDP/jobs data, big financial figures, central schemes, heads of national/financial bodies, India's rank in major indexes, top national/international awards, summits involving India.
  M: other appointments, defence exercises and deals, bilateral meetings, science firsts, state schemes, sports titles, UN-observed days.
  L: local events, entertainment, record attempts, minor anniversaries, trivia.
e: true if it is about banking, finance, economy, markets or regulation.
a: true if it is about agriculture, rural development, cooperatives, fisheries, environment or climate.
ad: true only for advertisements, course promotions, contact or download prompts."""


async def classify(segs: list[dict], period: str) -> list[dict]:
    """Labels for up to BATCH segments, aligned by position. Segments the model
    skipped or mangled come back as None and are retried by the caller."""
    cats = "\n".join(f"{i + 1} {c}" for i, c in enumerate(CATEGORIES))
    body = "\n".join(f"[{i}]{' (section: ' + s['section'] + ')' if s['section'] else ''} "
                     f"{(s['heading'] + ': ') if s['heading'] else ''}{s['text'][:900]}" for i, s in enumerate(segs))
    payload = {"messages": [{"role": "system", "content": SYSTEM.format(period=period, cats=cats)},
                            {"role": "user", "content": body}],
               "temperature": 0, "max_tokens": 220 * len(segs) + 500, "reasoning_effort": "low",
               "response_format": {"type": "json_object"}}
    text, last = "", None
    for model in [CLASSIFY_MODEL]:
        try:
            text = await groq_chat({**payload, "model": model})
            if text:
                break
        except CapacityError:
            raise
        except RuntimeError as e:
            last = e
    if not text:
        raise RuntimeError(str(last or "The AI returned nothing"))
    try:
        data = json.loads(text)
    except ValueError:
        try:
            data = _extract_object(text)
        except Exception:
            data = {}
    by_i = {}
    for it in data.get("items", []) if isinstance(data, dict) else []:
        try:
            by_i[int(it["i"])] = it
        except (KeyError, TypeError, ValueError):
            continue
    return [_clean(by_i.get(i), s) for i, s in enumerate(segs)]


_SECTION_CATS = [(r"rank|report|index|survey", "Important Reports & Indexes"), (r"scheme|yojana", "Government Schemes"),
                 (r"appoint|resign", "Appointments"), (r"award|honou?r|prize", "Awards & Honours"), (r"bank|econom|financ", "Banking & Economy"),
                 (r"\brbi\b", "RBI Updates"), (r"business|corporate|compan", "Business & Corporate Affairs"), (r"defen[cs]e", "Defence"),
                 (r"science|technolog", "Science & Technology"), (r"sport", "Sports"), (r"book|author", "Books & Authors"),
                 (r"important day|anniversar|days", "Important Days & Anniversaries"), (r"summit|conference|meeting", "Summits & Conferences"),
                 (r"environment|ecolog|climate", "Environment & Ecology"), (r"international|world", "International Affairs"),
                 (r"state", "State Affairs"), (r"national", "National Affairs")]


def implied_categories(seg: dict) -> list[str]:
    """Categories the item carries whatever the model picks as the main one: the
    section it is printed under, and unmistakable wording."""
    out = []
    sec = (seg.get("section") or "").lower()
    for pat, cat in _SECTION_CATS:
        if sec and re.search(pat, sec):
            out.append(cat)
            break
    t = seg["text"]
    if re.search(r"\byojana\b|\bscheme\b|\bPM[- ][A-Z]\w+.*\b(mission|abhiyan|nidhi)\b", t, re.I if "yojana" in t.lower() or "scheme" in t.lower() else 0) or re.search(r"PM SVANidhi|\bAbhiyan\b", t):
        out.append("Government Schemes")
    if re.search(r"\bRBI\b|Reserve Bank of India", t):
        out.append("RBI Updates")
    if re.search(r"\branked?\b.*\b(index|report|ranking|list)\b|\b(index|ranking|survey)\b.*\branked?\b", t, re.I):
        out.append("Important Reports & Indexes")
    return out


def key_figures(text: str) -> list[str]:
    pat = r"(?:₹|\$|USD\s|Rs\.?\s?)\s?\d[\d,.]*(?:\s?[-–]\s?\d[\d,.]*)?(?:\s(?:lakh crore|lakh|crore|billion|million|trillion))?|\d[\d,.]*\s?%|\d[\d,.]*\s(?:lakh crore|lakh|crore|billion|million|trillion|GW|MW|km)\b|\b\d+(?:st|nd|rd|th)\b(?!\s(?:to|January|February|March|April|May|June|July|August|September|October|November|December))"
    return list(dict.fromkeys(f.strip().rstrip(".,") for f in re.findall(pat, text)))[:10]


def headline(seg: dict) -> str:
    """The item's own opening words. A model-written headline can quietly change
    a fact, and it is what search results and the assistant see first."""
    if seg.get("heading"):
        return seg["heading"][:160]
    t = re.split(r"\s*Figure:", seg["text"])[0].strip()
    first = re.split(r"(?<=[a-z0-9)%’'”\"])[.;]\s", t)[0].rstrip(".")
    if len(first) <= 120:
        return first
    cut = first[:112]
    return cut[:cut.rfind(" ")].rstrip(",;") + "…"


def _in(text: str, v: str) -> bool:
    norm = lambda s: re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()
    v = norm(v)
    return bool(v) and v in norm(text)


def _clean(it, seg) -> dict | None:
    if not isinstance(it, dict):
        return None
    src = f"{seg['heading']} {seg['text']} {seg['section']}"
    try:
        c = int(it.get("c"))
    except (TypeError, ValueError):
        c = 0
    r = str(it.get("r") or "").strip().upper()[:1]
    if not 1 <= c <= len(CATEGORIES) or r not in PRIORITY:
        return None

    def lst(k):
        v = it.get(k)
        return [str(x).strip()[:120] for x in v if _in(src, str(x))][:12] if isinstance(v, list) else []
    try:
        c2 = int(it.get("c2") or 0)
    except (TypeError, ValueError):
        c2 = 0
    cats = [CATEGORIES[c - 1]] + ([CATEGORIES[c2 - 1]] if 1 <= c2 <= len(CATEGORIES) else []) + implied_categories(seg)
    d = str(it.get("d") or "")
    date = d if re.fullmatch(r"\d{4}-\d{2}-\d{2}", d) and re.search(rf"\b0?{int(d[8:10])}(st|nd|rd|th)?\b", src) else ""
    return {"title": headline(seg), "category": CATEGORIES[c - 1], "categories": list(dict.fromkeys(cats)), "eventDate": date, "names": lst("n"), "organizations": lst("o"),
            "locations": lst("l"), "figures": key_figures(seg["text"]),
            "importance": PRIORITY[r], "isFinance": it.get("e") is True, "isRural": it.get("a") is True,
            "priorities": exam_priorities(CATEGORIES[c - 1], PRIORITY[r], it.get("e") is True, it.get("a") is True), "ad": it.get("ad") is True}
