"""
OCR for image-based pages in General Awareness PDFs.

Two engines, used together:
  * Vision model (Groq, GA_VISION_MODEL) - reads the page image. Best reading
    order on the multi-column infographic pages these PDFs are made of, and the
    only one of the two that reads the rupee sign correctly.
  * Tesseract (tesserocr wheel + data/tessdata, no system package needed) -
    gives line positions and a confidence, cross-checks the vision text, and is
    the fallback when the vision model is unavailable.

The vision text is the stored page text. Figures it reports that Tesseract did
not see are flagged on the record ("verify figures") rather than trusted.
"""
from __future__ import annotations

import asyncio
import base64
import io
import logging
import os
import re
from pathlib import Path

import httpx
import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c

from utils.ai import GROQ_API_KEY, GROQ_URL
from utils.govt_exam_chat import reset_seconds

log = logging.getLogger(__name__)

VISION_MODEL = os.getenv("GA_VISION_MODEL", "qwen/qwen3.8-27b")
TESSDATA = os.getenv("GA_TESSDATA", str(Path(__file__).parent.parent / "data" / "tessdata"))
MAX_INLINE_WAIT = 90     # longest single wait for the provider's per-minute budget
MAX_TRIES = 6


class CapacityError(Exception):
    """Provider budget is used up; try again after `retry_after` seconds."""
    def __init__(self, retry_after: float):
        super().__init__("AI capacity reached")
        self.retry_after = retry_after


async def groq_chat(payload: dict, timeout: int = 90) -> str:
    """One chat completion, waiting out short per-minute limits. Raises
    CapacityError when the wait is long, RuntimeError on any other failure."""
    if not GROQ_API_KEY:
        raise RuntimeError("AI service is not configured")
    wait = 20.0
    for attempt in range(MAX_TRIES):
        try:
            async with httpx.AsyncClient(timeout=timeout) as c:
                r = await c.post(GROQ_URL, headers={"Authorization": f"Bearer {GROQ_API_KEY}"}, json=payload)
        except httpx.HTTPError as e:
            if attempt == MAX_TRIES - 1:
                raise RuntimeError(f"AI service unreachable ({type(e).__name__})")
            await asyncio.sleep(3 * (attempt + 1))
            continue
        if r.status_code == 429:
            wait = reset_seconds(r) or 20.0
            if wait > MAX_INLINE_WAIT:
                raise CapacityError(wait)
            await asyncio.sleep(wait + 1)
            continue
        if r.status_code >= 500 and attempt < MAX_TRIES - 1:
            await asyncio.sleep(3 * (attempt + 1))
            continue
        if r.status_code >= 400:
            raise RuntimeError(f"AI service error {r.status_code}: {r.text[:160]}")
        return (r.json()["choices"][0]["message"].get("content") or "").strip()
    raise CapacityError(max(wait, 60))


# ── page inspection / rendering (sync - call in a thread) ─────────────────────

def inspect_page(pdf, index: int) -> dict:
    """Native text plus whether the page needs OCR. A page with a little text
    (a watermark or page number) over a full-page image still needs it."""
    page = pdf[index]
    try:
        tp = page.get_textpage()
        try:
            text = tp.get_text_range() or ""
        finally:
            tp.close()
        w, h = page.get_size()
        cover = 0.0
        for o in page.get_objects(filter=[pdfium_c.FPDF_PAGEOBJ_IMAGE], max_depth=4):
            try:
                left, bottom, right, top = o.get_bounds()
                cover = max(cover, abs(right - left) * abs(top - bottom) / max(1.0, w * h))
            except Exception:
                continue
        chars = len(re.sub(r"\s", "", text))
        return {"text": text, "needsOcr": chars < 80 or (cover > 0.6 and chars < 400),
                "blank": chars == 0 and cover == 0, "w": w, "h": h}
    finally:
        page.close()


def render(raw: bytes, page_no: int, width: int):
    pdf = pdfium.PdfDocument(raw)
    try:
        page = pdf[page_no - 1]
        try:
            return page.render(scale=width / max(1.0, page.get_width())).to_pil().convert("RGB")
        finally:
            page.close()
    finally:
        pdf.close()


def jpeg(im, quality: int = 85) -> bytes:
    b = io.BytesIO()
    im.save(b, "JPEG", quality=quality)
    return b.getvalue()


# ── Tesseract ─────────────────────────────────────────────────────────────────

def tesseract_available() -> bool:
    try:
        import tesserocr  # noqa: F401
    except Exception:
        return False
    return os.path.exists(os.path.join(TESSDATA, "eng.traineddata"))


def tesseract_page(im) -> dict:
    """{text, confidence, lines:[{t,x,y,w,h,c}]} - positions normalised 0-1."""
    import tesserocr
    from PIL import ImageOps
    g = ImageOps.grayscale(im)
    lines = []
    with tesserocr.PyTessBaseAPI(path=TESSDATA, lang="eng", psm=tesserocr.PSM.AUTO) as api:
        api.SetImage(g)
        api.SetSourceResolution(250)
        text = api.GetUTF8Text() or ""
        conf = int(api.MeanTextConf() or 0)
        it = api.GetIterator()
        if it:
            lvl = tesserocr.RIL.TEXTLINE
            for el in tesserocr.iterate_level(it, lvl):
                try:
                    t = (el.GetUTF8Text(lvl) or "").strip()
                    box = el.BoundingBox(lvl)
                    c = el.Confidence(lvl)
                except RuntimeError:
                    continue
                if not box or c < 35 or len(re.sub(r"\W", "", t)) < 2:
                    continue
                x0, y0, x1, y1 = box
                lines.append({"t": t[:300], "x": round(x0 / g.width, 4), "y": round(y0 / g.height, 4),
                              "w": round((x1 - x0) / g.width, 4), "h": round((y1 - y0) / g.height, 4), "c": int(c)})
    return {"text": text, "confidence": conf, "lines": lines[:400]}


# ── vision ────────────────────────────────────────────────────────────────────

VISION_PROMPT = """Transcribe this page of an Indian current-affairs PDF.
First line: "PAGE: content" if it carries news/study material, or "PAGE: promo" if it is only an advertisement (course packs, subscriptions, app downloads, cover page).
For a promo page write one line naming what is advertised and stop.
For a content page, transcribe ALL text exactly as printed, in reading order (finish a numbered item before the next; follow item numbers across columns):
- Section titles as "## Title".
- Each news item as its own paragraph, starting with its printed number if it has one (e.g. "16. Kerala: ...").
- Tables as markdown tables.
- If a chart, map or infographic carries information that is not printed as text, add a line "Figure: ..." after that item. Do not describe decorative photos or logos.
Copy names, dates, figures, currency signs and units exactly. Never add, correct or infer anything. No commentary."""


async def vision_page(image_jpeg: bytes) -> dict:
    """{promo, text}. Raises CapacityError / RuntimeError."""
    out = await groq_chat({
        "model": VISION_MODEL, "temperature": 0, "max_tokens": 3500, "reasoning_effort": "none",
        "messages": [{"role": "user", "content": [
            {"type": "text", "text": VISION_PROMPT},
            {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + base64.b64encode(image_jpeg).decode()}}]}],
    })
    out = re.sub(r"<think>.*?</think>", "", out, flags=re.S).strip()
    m = re.match(r"\W*PAGE:\s*(content|promo)\W*", out, re.I)
    promo = bool(m and m.group(1).lower() == "promo")
    text = (out[m.end():] if m else out).strip()
    if len(text) < 5:
        raise RuntimeError("The vision model returned no text")
    return {"promo": promo, "text": text}


# ── cross-checking and positions ──────────────────────────────────────────────

def tokens(s: str) -> list[str]:
    return [t for t in re.findall(r"[a-z0-9]+", (s or "").lower().replace(",", "")) if len(t) > 2 or t.isdigit()]


def figures(s: str) -> list[str]:
    return [f.replace(",", "").rstrip(".") for f in re.findall(r"\d[\d,]*(?:\.\d+)?", s or "")]


def agreement(text: str, tess_text: str) -> float:
    a = tokens(text)
    seen = set(tokens(tess_text))
    return round(sum(t in seen for t in a) / len(a), 3) if a else 0.0


def unverified_figures(text: str, tess_text: str) -> list[str]:
    """Figures Tesseract didn't see. A misread currency sign glued to the front
    ("21,976" for a rupee 1,976) still counts as seen."""
    seen = figures(tess_text)
    return [f for f in dict.fromkeys(figures(text)) if len(f) > 1 and not any(s == f or (len(f) > 2 and s.endswith(f)) for s in seen)]


def locate(text: str, lines: list[dict]) -> list[dict]:
    """Rectangles of the page lines that carry this passage."""
    want = set(tokens(text))
    hits = []
    for ln in lines:
        t = tokens(ln["t"])
        n = sum(x in want for x in t)
        if t and n / len(t) >= 0.6 and (n >= 2 or any(len(x) > 6 and x in want for x in t)):
            hits.append((n, ln))
    if not hits:
        return []
    # Keep the neighbourhood of the strongest line: common words also match
    # lines of other items elsewhere on the page.
    best = max(hits, key=lambda h: h[0])[1]
    cx = best["x"] + best["w"] / 2
    keep = [ln for _, ln in hits if abs(ln["y"] - best["y"]) < 0.11 and (best["w"] > 0.5 or abs(ln["x"] + ln["w"] / 2 - cx) < 0.3)]
    return [{k: ln[k] for k in ("x", "y", "w", "h")} for ln in sorted(keep, key=lambda q: (q["y"], q["x"]))][:40]
