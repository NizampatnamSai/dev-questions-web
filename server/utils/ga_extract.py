"""
PDF text + image extraction for the General Awareness module.

Synchronous and CPU-bound on purpose — callers run it in a worker thread
(asyncio.to_thread) so a 100-page compilation never blocks the event loop.

Uses pypdfium2, which is already installed as pdfplumber's rendering
dependency: it is several times faster than pdfplumber's pdfminer text path,
and it can hand back embedded JPEG/JPEG-2000 streams byte-for-byte, so most
extracted images keep their original quality.

Text is split into page-tagged chunks along heading-like lines. Current
affairs compilations are mostly "headline + 1-3 paragraphs" items, so a chunk
usually ends up being one news item — which is what retrieval wants, and what
the dashboard counts as a "topic". Every chunk keeps its 1-based page number
so AI answers can cite the original page.
"""
from __future__ import annotations

import hashlib
import io
import re
from dataclasses import dataclass, field

import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c

MAX_CHUNK_CHARS = 1400
MIN_CHUNK_CHARS = 180
MIN_IMAGE_PX = 140            # skip icons, bullets, separators
MIN_IMAGE_BYTES = 6 * 1024
MAX_IMAGES_PER_PDF = 80
MAX_IMAGE_BYTES = 4 * 1024 * 1024

_NUMBERED = re.compile(r"^(\d{1,3}[.)]|Q\.?\s?\d{1,3}[.):]?|[•▪■►●])\s+\S")
_ENDS_SENTENCE = re.compile(r"[.,;:]$")


@dataclass
class ExtractedImage:
    page: int
    data: bytes
    content_type: str
    width: int
    height: int
    sha256: str


@dataclass
class ExtractResult:
    page_count: int
    pages: list[str] = field(default_factory=list)
    chunks: list[dict] = field(default_factory=list)   # {page, seq, heading, text}
    images: list[ExtractedImage] = field(default_factory=list)
    image_error: str | None = None


def page_count(raw: bytes) -> int:
    pdf = pdfium.PdfDocument(raw)
    try:
        return len(pdf)
    finally:
        pdf.close()


def _clean_lines(text: str) -> list[str]:
    lines = []
    for ln in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        ln = re.sub(r"[ \t ]+", " ", ln).strip()
        if ln:
            lines.append(ln)
    return lines


def _is_heading(line: str, next_line: str | None) -> bool:
    if not next_line or len(line) < 8 or len(line) > 120:
        return False
    if _NUMBERED.match(line):
        return True
    if _ENDS_SENTENCE.search(line):
        return False
    words = [w for w in re.split(r"\s+", line) if w[:1].isalpha()]
    if len(words) < 2:
        return False
    if line.isupper():
        return True
    caps = sum(1 for w in words if w[0].isupper())
    # Title-case headline followed by a longer body line.
    return caps / len(words) >= 0.6 and len(next_line) > len(line)


def _split_long(text: str) -> list[str]:
    if len(text) <= MAX_CHUNK_CHARS:
        return [text]
    out, cur = [], ""
    for sent in re.split(r"(?<=[.!?])\s+", text):
        if cur and len(cur) + len(sent) + 1 > MAX_CHUNK_CHARS:
            out.append(cur)
            cur = sent
        else:
            cur = f"{cur} {sent}".strip()
    if cur:
        out.append(cur)
    # A single "sentence" longer than the cap (tables, lists) — hard split.
    final = []
    for piece in out:
        while len(piece) > MAX_CHUNK_CHARS * 1.5:
            final.append(piece[:MAX_CHUNK_CHARS])
            piece = piece[MAX_CHUNK_CHARS:]
        final.append(piece)
    return final


def chunk_page(page_no: int, text: str) -> list[dict]:
    lines = _clean_lines(text)
    items: list[tuple[str, list[str]]] = []
    heading, body = "", []
    for i, ln in enumerate(lines):
        nxt = lines[i + 1] if i + 1 < len(lines) else None
        if _is_heading(ln, nxt) and (body or heading):
            items.append((heading, body))
            heading, body = ln, []
        elif _is_heading(ln, nxt) and not body:
            heading = ln
        else:
            body.append(ln)
    items.append((heading, body))

    # Merge tiny items into the previous one so a stray short line doesn't
    # become its own "topic".
    merged: list[tuple[str, str]] = []
    for h, b in items:
        txt = " ".join(b).strip()
        if not txt and not h:
            continue
        if merged and len(txt) + len(h) < MIN_CHUNK_CHARS and len(merged[-1][1]) < MAX_CHUNK_CHARS:
            ph, pt = merged[-1]
            merged[-1] = (ph, f"{pt} {h} {txt}".strip())
        else:
            merged.append((h, txt))

    chunks, seq = [], 0
    for h, txt in merged:
        for piece in _split_long(txt or h):
            chunks.append({"page": page_no, "seq": seq, "heading": h[:160], "text": piece})
            seq += 1
    return chunks


def _detect_type(data: bytes) -> str | None:
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:12] == b"\x00\x00\x00\x0cjP  \r\n\x87\n" or data[:4] == b"\xff\x4f\xff\x51":
        return "image/jp2"
    return None


def _to_browser_format(data: bytes, ctype: str) -> tuple[bytes, str] | None:
    """JPEG/PNG pass through untouched. JPEG 2000 isn't displayable in most
    browsers, so it is re-encoded to PNG (lossless) if Pillow can read it."""
    if ctype in ("image/jpeg", "image/png"):
        return data, ctype
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(data))
        out = io.BytesIO()
        im.save(out, format="PNG", optimize=True)
        return out.getvalue(), "image/png"
    except Exception:
        return None


def extract(raw: bytes, with_images: bool = True, progress=None) -> ExtractResult:
    pdf = pdfium.PdfDocument(raw)
    try:
        n = len(pdf)
        res = ExtractResult(page_count=n)
        seen: set[str] = set()
        for i in range(n):
            page = pdf[i]
            try:
                tp = page.get_textpage()
                try:
                    text = tp.get_text_range() or ""
                finally:
                    tp.close()
                res.pages.append(text)
                res.chunks.extend(chunk_page(i + 1, text))

                if with_images and len(res.images) < MAX_IMAGES_PER_PDF:
                    try:
                        for obj in page.get_objects(filter=[pdfium_c.FPDF_PAGEOBJ_IMAGE], max_depth=4):
                            if len(res.images) >= MAX_IMAGES_PER_PDF:
                                break
                            try:
                                w, h = obj.get_px_size()
                            except Exception:
                                continue
                            if w < MIN_IMAGE_PX or h < MIN_IMAGE_PX:
                                continue
                            buf = io.BytesIO()
                            try:
                                obj.extract(buf, fb_format="png")
                            except Exception:
                                continue
                            data = buf.getvalue()
                            if len(data) < MIN_IMAGE_BYTES or len(data) > MAX_IMAGE_BYTES:
                                continue
                            ctype = _detect_type(data)
                            conv = _to_browser_format(data, ctype) if ctype else None
                            if not conv:
                                continue
                            data, ctype = conv
                            digest = hashlib.sha256(data).hexdigest()
                            # Headers/logos repeat on every page — keep the first only.
                            if digest in seen:
                                continue
                            seen.add(digest)
                            res.images.append(ExtractedImage(i + 1, data, ctype, int(w), int(h), digest))
                    except Exception as e:  # image extraction must never sink text extraction
                        res.image_error = str(e)[:200]
            finally:
                page.close()
            if progress:
                progress(i + 1, n)
        return res
    finally:
        pdf.close()


def page_text_map(chunks: list[dict]) -> dict[int, str]:
    out: dict[int, list[str]] = {}
    for c in chunks:
        out.setdefault(c["page"], []).append(((c.get("heading") or "") + " " + c["text"]).strip())
    return {p: "\n".join(v) for p, v in out.items()}
