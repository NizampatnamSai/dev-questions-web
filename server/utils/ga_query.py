"""Reads filters out of a plain search phrase - "high priority RBI Grade B",
"November 2026 appointments", "government schemes" - leaving the words to look
up in the text."""
from __future__ import annotations

import re

from utils.ga_naming import MONTHS
from utils.ga_records import CATEGORIES

_EXAMS = [("rbi grade b", "rbi-grade-b"), ("rbi assistant", "rbi-assistant"), ("nabard grade a", "nabard-grade-a"),
          ("ibps rrb po", "ibps-rrb-po"), ("rrb po", "ibps-rrb-po"), ("ibps clerk", "ibps-clerk"), ("sbi clerk", "sbi-clerk"),
          ("ibps po", "ibps-po"), ("sbi po", "sbi-po")]
_ALIAS = {"government schemes": "Government Schemes", "govt schemes": "Government Schemes", "schemes": "Government Schemes",
          "appointments": "Appointments", "awards": "Awards & Honours", "banking and economy": "Banking & Economy",
          "rbi updates": "RBI Updates", "reports": "Important Reports & Indexes", "important days": "Important Days & Anniversaries",
          "national news": "National Affairs", "international news": "International Affairs", "state news": "State Affairs",
          "books": "Books & Authors", "summits": "Summits & Conferences", "science and technology": "Science & Technology",
          **{c.lower(): c for c in CATEGORIES}}
_FILLER = set("show find search list all me the for of in on about related to current affairs news items give any from with and".split())


def parse(q: str) -> dict:
    s = " " + re.sub(r"\s+", " ", q.lower()) + " "
    out = {"priority": None, "exam": None, "year": None, "month": None, "category": None}

    def take(phrase):
        nonlocal s
        pat = rf"(?<!\w){re.escape(phrase)}(?!\w)"
        if re.search(pat, s):
            s = re.sub(pat, " ", s, count=1)
            return True
        return False
    for phrase, p in (("high-priority", "high"), ("high priority", "high"), ("must read", "high"), ("must-read", "high"),
                      ("medium-priority", "medium"), ("medium priority", "medium"), ("low-priority", "low"), ("low priority", "low")):
        if take(phrase):
            out["priority"] = p
            break
    for phrase, e in _EXAMS:
        if take(phrase):
            out["exam"] = e
            break
    for phrase in sorted(_ALIAS, key=len, reverse=True):
        if take(phrase):
            out["category"] = _ALIAS[phrase]
            break
    for i, m in enumerate(MONTHS, 1):
        # "May" alone is usually the verb, so it needs a year next to it.
        pat = rf"(?<!\w){m.lower()}(\s+(20\d\d))(?!\w)" if m == "May" else rf"(?<!\w){m.lower()}(\s+(20\d\d))?(?!\w)"
        g = re.search(pat, s)
        if g:
            out["month"], out["year"] = i, int(g.group(2)) if g.group(2) else None
            s = s[:g.start()] + " " + s[g.end():]
            break
    words = s.split()
    kept = [w for w in words if w not in _FILLER]
    if kept or any(out[k] for k in ("priority", "exam", "category", "month")):
        words = kept
    out["text"] = " ".join(words).strip()
    return out


def text_queries(text: str) -> list[str]:
    """Every word first; if that finds nothing, any word."""
    words = re.findall(r"[\w&.\-]+", text)
    if len(words) < 2:
        return [text] if text else []
    return [" ".join(f'"{w}"' for w in words), " ".join(words)]
