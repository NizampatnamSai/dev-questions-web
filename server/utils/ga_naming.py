"""Labels, period math and download filenames for General Awareness PDFs.
Mirrored on the client in components/ga/gaModel.js — keep the two in step."""
from __future__ import annotations

import calendar
import re
from datetime import date, timedelta

MONTHS = ["January", "February", "March", "April", "May", "June", "July",
          "August", "September", "October", "November", "December"]


def parse_date(s: str | None) -> date | None:
    if not s:
        return None
    try:
        return date.fromisoformat(str(s)[:10])
    except ValueError:
        return None


def month_bounds(year: int, month: int) -> tuple[date, date]:
    return date(year, month, 1), date(year, month, calendar.monthrange(year, month)[1])


def majority_month(start: date, end: date) -> tuple[int, int]:
    """The month holding most days of the range — a week of 29 Oct–4 Nov
    belongs to November. Ties go to the month of the start date."""
    counts: dict[tuple[int, int], int] = {}
    d = start
    while d <= end and len(counts) < 3 and (d - start).days < 62:
        counts[(d.year, d.month)] = counts.get((d.year, d.month), 0) + 1
        d += timedelta(days=1)
    first = (start.year, start.month)
    return max(counts, key=lambda k: (counts[k], k == first))


def week_of_month(start: date, year: int, month: int) -> int:
    if (start.year, start.month) != (year, month):
        return 1
    return min(5, (start.day - 1) // 7 + 1)


def _fmt_range(s: date | None, e: date | None) -> str:
    if not s or not e:
        return ""
    if s.year == e.year and s.month == e.month:
        return f"{s.day}–{e.day} {MONTHS[s.month - 1][:3]} {s.year}"
    if s.year == e.year:
        return f"{s.day} {MONTHS[s.month - 1][:3]} – {e.day} {MONTHS[e.month - 1][:3]} {e.year}"
    return f"{s.day} {MONTHS[s.month - 1][:3]} {s.year} – {e.day} {MONTHS[e.month - 1][:3]} {e.year}"


def period_label(p: dict) -> str:
    if p.get("type") == "monthly":
        return f"{MONTHS[int(p['month']) - 1]} {p['year']}"
    return _fmt_range(parse_date(p.get("startDate")), parse_date(p.get("endDate")))


def default_title(p: dict) -> str:
    if p.get("type") == "monthly":
        return f"{p['source']} Monthly Current Affairs — {period_label(p)}"
    wk = week_of_month(parse_date(p["startDate"]), int(p["year"]), int(p["month"]))
    return f"{p['source']} Weekly Current Affairs — Week {wk} ({period_label(p)})"


def _safe(s: str) -> str:
    s = re.sub(r"[^A-Za-z0-9._-]+", "-", s or "").strip("-")
    return s[:60] or "file"


def download_name(p: dict) -> str:
    src = _safe(p.get("source", "Other"))
    if p.get("type") == "monthly":
        return f"{src}_Monthly_{MONTHS[int(p['month']) - 1]}-{p['year']}.pdf"
    return f"{src}_Weekly_{p.get('startDate')}_to_{p.get('endDate')}.pdf"


def search_blob(p: dict) -> str:
    """Denormalised text the library's metadata search runs against — title,
    source, type, month names (long and short), the date range and notes."""
    parts = [p.get("title", ""), p.get("source", ""), p.get("type", ""), p.get("description", ""),
             p.get("fileName", ""), period_label(p)]
    try:
        m = int(p["month"])
        parts += [MONTHS[m - 1], MONTHS[m - 1][:3], str(p["year"]), f"{MONTHS[m - 1]} {p['year']}"]
    except (KeyError, ValueError, TypeError):
        pass
    if p.get("type") == "weekly":
        parts += [p.get("startDate", ""), p.get("endDate", ""), "week"]
    return " ".join(str(x) for x in parts if x).lower()
