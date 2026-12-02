import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import "./ga.css";
import { downloadPdf, ga, imageUrlWith, mediaToken, pageThumbWith, pdfFileUrl } from "./gaApi";
import { COLORS, COLOR_IDS, DEFAULT_CATEGORY, STAGES, apiError, examName, isProcessing, stageOf, fmtBytes, periodText, sourceLabel } from "./gaModel";
import HighlightDialog from "./HighlightDialog";
import { ProgressBar, Spinner, btn, inputCls } from "./ui";

// In-app reader for an uploaded current-affairs PDF.
//
// pdf.js renders each page to a canvas plus a transparent, selectable text
// layer on top. Selecting text offers "highlight" — the selection's rectangles
// are stored normalised to the page (0–1), so they line up again at any zoom.
// Pages render only while near the viewport and are released when scrolled
// far away, so a 150-page compilation doesn't hold 150 canvases in memory.

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const MIN_SCALE = 0.5;
const MAX_SCALE = 3;

function mergeRects(rects) {
  const out = [];
  for (const r of rects.sort((a, b) => a.y - b.y || a.x - b.x)) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.y - r.y) < 0.004 && Math.abs(last.h - r.h) < 0.006 && r.x <= last.x + last.w + 0.01) {
      const right = Math.max(last.x + last.w, r.x + r.w);
      last.x = Math.min(last.x, r.x);
      last.w = right - last.x;
    } else out.push({ ...r });
  }
  return out;
}

const round4 = (n) => Math.round(n * 10000) / 10000;

function placeOcrLines(root, lines, viewport) {
  root.replaceChildren();
  const ctx = document.createElement("canvas").getContext("2d");
  for (const ln of lines) {
    const s = document.createElement("span");
    s.textContent = ln.t;
    const h = ln.h * viewport.height;
    const size = Math.max(4, h * 0.85);
    ctx.font = `${size}px sans-serif`;
    const w = ctx.measureText(ln.t).width || 1;
    Object.assign(s.style, { left: `${ln.x * 100}%`, top: `${ln.y * 100}%`, fontSize: `${size}px`, lineHeight: `${h}px`, fontFamily: "sans-serif", transform: `scaleX(${(ln.w * viewport.width) / w})` });
    root.append(s, document.createElement("br"));
  }
}

const PageView = memo(function PageView({ doc, pageNumber, scale, baseSize, near, highlights, searchQuery, onSize, onHighlightClick, ocr, loadLines }) {
  const canvasRef = useRef(null);
  const textRef = useRef(null);
  const [size, setSize] = useState(null);
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    if (!near || !doc) return undefined;
    let cancelled = false;
    let renderTask = null;
    let textLayer = null;
    (async () => {
      const page = await doc.getPage(pageNumber);
      if (cancelled) return;
      const viewport = page.getViewport({ scale });
      const unscaled = page.getViewport({ scale: 1 });
      setSize({ w: viewport.width, h: viewport.height });
      onSize?.(pageNumber, { w: unscaled.width, h: unscaled.height });
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      const ctx = canvas.getContext("2d");
      renderTask = page.render({ canvasContext: ctx, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null });
      await renderTask.promise;
      if (cancelled || !textRef.current) return;
      textRef.current.replaceChildren();
      textLayer = new pdfjsLib.TextLayer({ textContentSource: page.streamTextContent(), container: textRef.current, viewport });
      await textLayer.render();
      // A scanned page has no text of its own: lay the OCR lines over the image
      // so its words can be selected and highlighted like any other page.
      if (!cancelled && ocr && textRef.current && textRef.current.textContent.trim().length < 80) {
        try { placeOcrLines(textRef.current, await loadLines(pageNumber), viewport); } catch { /* reading still works without it */ }
      }
      if (!cancelled) setRendered(true);
    })().catch((e) => {
      if (e?.name !== "RenderingCancelledException" && !cancelled) console.warn("PDF page render failed", e);
    });
    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
      setRendered(false);
      // Release the canvas backing store — this is what keeps memory flat.
      if (canvasRef.current) { canvasRef.current.width = 0; canvasRef.current.height = 0; }
      textRef.current?.replaceChildren();
    };
  }, [near, doc, pageNumber, scale, onSize, ocr, loadLines]);

  // Mark spans matching the in-PDF search.
  useEffect(() => {
    const root = textRef.current;
    if (!root || !rendered) return;
    const q = (searchQuery || "").trim().toLowerCase();
    root.querySelectorAll("span.ga-search-hit").forEach((s) => s.classList.remove("ga-search-hit"));
    if (q.length < 2) return;
    root.querySelectorAll("span").forEach((s) => {
      if (s.childElementCount === 0 && s.textContent.toLowerCase().includes(q)) s.classList.add("ga-search-hit");
    });
  }, [searchQuery, rendered]);

  const w = size?.w ?? baseSize.w * scale;
  const h = size?.h ?? baseSize.h * scale;

  const onClick = (e) => {
    if (!highlights.length) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    const hit = highlights.find((hl) => hl.rects?.some((rc) => x >= rc.x && x <= rc.x + rc.w && y >= rc.y - 0.003 && y <= rc.y + rc.h + 0.003));
    if (hit) onHighlightClick(hit);
  };

  return (
    <div
      data-page={pageNumber}
      className="ga-page relative mx-auto bg-white shadow-md select-text"
      style={{ width: w, height: h, "--scale-factor": scale }}
      onClick={onClick}
    >
      <canvas ref={canvasRef} className="absolute inset-0 block" aria-hidden="true" />
      {highlights.map((hl) =>
        (hl.rects || []).map((rc, i) => (
          <div
            key={`${hl.id}-${i}`}
            className="absolute pointer-events-none mix-blend-multiply rounded-[2px]"
            style={{ left: `${rc.x * 100}%`, top: `${rc.y * 100}%`, width: `${rc.w * 100}%`, height: `${rc.h * 100}%`, background: COLORS[hl.color]?.overlay || COLORS.yellow.overlay, zIndex: 1 }}
          />
        ))
      )}
      <div ref={textRef} className="textLayer" />
      {near && !rendered && (
        <div className="absolute inset-0 flex items-center justify-center text-slate-300 pointer-events-none"><Spinner className="w-6 h-6" /></div>
      )}
      <span className="absolute -bottom-5 left-0 right-0 text-center text-[10px] text-slate-400 select-none pointer-events-none">{pageNumber}</span>
    </div>
  );
});

export default function PdfReader({ pdf: initialPdf, initialPage = 1, onClose, onAskAi, onChanged }) {
  const [pdf, setPdf] = useState(initialPdf);
  const [doc, setDoc] = useState(null);
  const [loadPct, setLoadPct] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [numPages, setNumPages] = useState(0);
  const [baseSize, setBaseSize] = useState({ w: 595, h: 842 });
  const [scale, setScale] = useState(1);
  const [page, setPage] = useState(initialPage);
  const [pageInput, setPageInput] = useState(String(initialPage));
  const [near, setNear] = useState(() => new Set([initialPage]));
  const [panel, setPanel] = useState(() => (window.innerWidth >= 1024 ? "highlights" : null)); // highlights | bookmarks | images | search | null
  const [highlights, setHighlights] = useState([]);
  const [bookmarks, setBookmarks] = useState([]);
  const [images, setImages] = useState(null);
  const [token, setToken] = useState(null);
  const [pages, setPages] = useState([]);
  const lineCache = useRef(new Map());
  const [lightbox, setLightbox] = useState(null);
  const [sel, setSel] = useState(null); // { page, text, rects }
  const [hlDialog, setHlDialog] = useState(null); // { value, editableText }
  const [savingHl, setSavingHl] = useState(false);
  const [searchQ, setSearchQ] = useState("");
  const [activeSearch, setActiveSearch] = useState("");
  const [searchResults, setSearchResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [isFs, setIsFs] = useState(false);
  const rootRef = useRef(null);
  const scrollRef = useRef(null);
  const fitted = useRef(false);
  const jumped = useRef(false);

  // ── load document ──────────────────────────────────────────────────────────
  useEffect(() => {
    let task = null;
    let cancelled = false;
    (async () => {
      try {
        const url = await pdfFileUrl(initialPdf.id);
        task = pdfjsLib.getDocument({ url, disableRange: true, isEvalSupported: false });
        task.onProgress = ({ loaded, total }) => total && setLoadPct((loaded / total) * 100);
        const d = await task.promise;
        if (cancelled) { d.destroy(); return; }
        const p1 = await d.getPage(1);
        const vp = p1.getViewport({ scale: 1 });
        setBaseSize({ w: vp.width, h: vp.height });
        setNumPages(d.numPages);
        setDoc(d);
      } catch (e) {
        if (!cancelled) setLoadError(e?.name === "PasswordException" ? "This PDF is password-protected." : "Couldn't open this PDF. Try downloading it instead.");
      }
    })();
    return () => { cancelled = true; task?.destroy(); };
  }, [initialPdf.id]);

  useEffect(() => () => { doc?.destroy(); }, [doc]);

  // Keep status and page details current while the PDF is being processed.
  const busy = isProcessing(pdf);
  useEffect(() => {
    const refresh = () => {
      ga.get(initialPdf.id).then(setPdf).catch(() => {});
      ga.pages(initialPdf.id).then((r) => setPages(r.pages)).catch(() => {});
    };
    refresh();
    if (!busy) return undefined;
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [initialPdf.id, busy]);
  useEffect(() => { if (panel === "pages" && !token) mediaToken().then(setToken).catch(() => {}); }, [panel, token]);
  const ocrKey = pages.filter((p) => p.method === "ocr" && p.ocrStatus === "done").map((p) => p.page).join(",");
  const ocrPages = useMemo(() => new Set(ocrKey ? ocrKey.split(",").map(Number) : []), [ocrKey]);
  const loadLines = useCallback(async (n) => {
    if (!lineCache.current.has(n)) lineCache.current.set(n, (await ga.page(initialPdf.id, n)).lines || []);
    return lineCache.current.get(n);
  }, [initialPdf.id]);

  const loadAnnotations = useCallback(async () => {
    try {
      const [h, b] = await Promise.all([ga.highlights({ pdfId: initialPdf.id, limit: 500 }), ga.bookmarks({ pdfId: initialPdf.id, limit: 500 })]);
      setHighlights(h.items);
      setBookmarks(b.items);
    } catch (err) { toast.error(apiError(err, "Couldn't load highlights.")); }
  }, [initialPdf.id]);
  useEffect(() => { loadAnnotations(); }, [loadAnnotations]);

  useEffect(() => {
    if (panel !== "images" || images) return;
    Promise.all([ga.images(initialPdf.id), mediaToken()])
      .then(([r, t]) => { setImages(r.images); setToken(t); })
      .catch((err) => { setImages([]); toast.error(apiError(err)); });
  }, [panel, images, initialPdf.id]);

  // Lock page scroll behind the reader.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.body.dataset.gaReader = "open"; // ga.css hides the floating scroll-to-top button
    return () => { document.body.style.overflow = prev; delete document.body.dataset.gaReader; };
  }, []);

  // ── fit width once, then honour zoom ───────────────────────────────────────
  const fitWidth = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const avail = el.clientWidth - (window.innerWidth < 640 ? 16 : 48);
    setScale(Math.max(MIN_SCALE, Math.min(window.innerWidth < 640 ? MAX_SCALE : 1.6, avail / baseSize.w)));
  }, [baseSize.w]);
  useEffect(() => { if (doc && !fitted.current) { fitted.current = true; fitWidth(); } }, [doc, fitWidth]);

  // Keep the reading position when zoom changes.
  const scrollRatio = useRef(0);
  const zoom = (next) => {
    const el = scrollRef.current;
    if (el) scrollRatio.current = el.scrollTop / Math.max(1, el.scrollHeight);
    setScale(Math.max(MIN_SCALE, Math.min(MAX_SCALE, Math.round(next * 100) / 100)));
  };
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && scrollRatio.current) el.scrollTop = scrollRatio.current * el.scrollHeight;
  }, [scale]);

  // ── page tracking + lazy rendering ─────────────────────────────────────────
  const pageEl = (n) => scrollRef.current?.querySelector(`[data-page="${n}"]`);
  const goTo = useCallback((n, behavior = "smooth") => {
    const target = Math.max(1, Math.min(numPages || 1, n));
    pageEl(target)?.scrollIntoView({ behavior, block: "start" });
    setPage(target);
    setPageInput(String(target));
  }, [numPages]);

  useEffect(() => {
    if (!doc || jumped.current) return;
    jumped.current = true;
    if (initialPage > 1) requestAnimationFrame(() => requestAnimationFrame(() => goTo(initialPage, "auto")));
  }, [doc, initialPage, goTo]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !numPages) return undefined;
    let raf = 0;
    const update = () => {
      raf = 0;
      const top = el.scrollTop, h = el.clientHeight;
      const pages = el.querySelectorAll("[data-page]");
      let current = 1;
      const nearSet = new Set();
      pages.forEach((p) => {
        const n = Number(p.dataset.page);
        const pt = p.offsetTop, pb = pt + p.offsetHeight;
        if (pt <= top + h * 0.4) current = n;
        if (pb > top - h * 1.5 && pt < top + h * 2.5) nearSet.add(n);
      });
      setPage((old) => (old === current ? old : current));
      setPageInput((v) => (document.activeElement?.id === "ga-page-input" ? v : String(current)));
      setNear((old) => (old.size === nearSet.size && [...nearSet].every((n) => old.has(n)) ? old : nearSet));
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(onScroll);
    ro.observe(el);
    update();
    return () => { el.removeEventListener("scroll", onScroll); ro.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, [numPages, scale]);

  const onSize = useCallback(() => {}, []);

  // ── selection → highlight ──────────────────────────────────────────────────
  useEffect(() => {
    let t = 0;
    const read = () => {
      const s = window.getSelection();
      if (!s || s.isCollapsed || !s.rangeCount) { setSel(null); return; }
      const text = s.toString().replace(/\s+/g, " ").trim();
      if (text.length < 2) { setSel(null); return; }
      const anchor = s.anchorNode?.parentElement?.closest?.(".ga-page");
      if (!anchor || !scrollRef.current?.contains(anchor)) { setSel(null); return; }
      const pr = anchor.getBoundingClientRect();
      const rects = [...s.getRangeAt(0).getClientRects()]
        .filter((r) => r.width > 1 && r.height > 1 && r.bottom > pr.top && r.top < pr.bottom)
        .map((r) => ({
          x: round4(Math.max(0, (r.left - pr.left) / pr.width)),
          y: round4(Math.max(0, (r.top - pr.top) / pr.height)),
          w: round4(Math.min(1, r.width / pr.width)),
          h: round4(Math.min(1, r.height / pr.height)),
        }));
      setSel({ page: Number(anchor.dataset.page), text: text.slice(0, 5000), rects: mergeRects(rects).slice(0, 60) });
    };
    const onChange = () => { clearTimeout(t); t = setTimeout(read, 220); };
    document.addEventListener("selectionchange", onChange);
    return () => { document.removeEventListener("selectionchange", onChange); clearTimeout(t); };
  }, []);

  const clearSelection = () => { window.getSelection()?.removeAllRanges(); setSel(null); };

  const saveHighlight = async (v) => {
    setSavingHl(true);
    try {
      if (v.id) {
        const saved = await ga.editHighlight(v.id, { color: v.color, category: v.category, examRelevance: v.examRelevance, note: v.note, text: v.text });
        setHighlights((hs) => hs.map((h) => (h.id === saved.id ? saved : h)));
        toast.success("Highlight updated");
      } else {
        const saved = await ga.addHighlight({ pdfId: pdf.id, page: v.page, text: v.text.trim(), color: v.color, category: v.category, examRelevance: v.examRelevance || [], note: v.note || "", rects: v.rects || [] });
        setHighlights((hs) => [...hs, saved].sort((a, b) => a.page - b.page));
        toast.success("Highlighted");
        onChanged?.();
      }
      setHlDialog(null);
      clearSelection();
    } catch (err) {
      toast.error(apiError(err, "Couldn't save the highlight."));
    } finally {
      setSavingHl(false);
    }
  };

  const quickHighlight = (color) => sel && saveHighlight({ ...sel, color, category: DEFAULT_CATEGORY, examRelevance: [], note: "" });

  const removeHighlight = async (h) => {
    try {
      await ga.removeHighlight(h.id);
      setHighlights((hs) => hs.filter((x) => x.id !== h.id));
      setHlDialog(null);
      toast.success("Highlight removed");
      onChanged?.();
    } catch (err) { toast.error(apiError(err)); }
  };

  const openHighlight = useCallback((h) => setHlDialog({ value: h, editableText: false }), []);

  // ── bookmarks ──────────────────────────────────────────────────────────────
  const pageBookmark = bookmarks.find((b) => b.page === page);
  const toggleBookmark = async () => {
    try {
      if (pageBookmark) {
        await ga.removeBookmark(pageBookmark.id);
        setBookmarks((bs) => bs.filter((b) => b.id !== pageBookmark.id));
        toast("Bookmark removed", { icon: "🔖" });
      } else {
        const b = await ga.addBookmark({ pdfId: pdf.id, page, title: `Page ${page}` });
        setBookmarks((bs) => [...bs.filter((x) => x.id !== b.id), b].sort((a, c) => a.page - c.page));
        toast.success(`Page ${page} bookmarked`);
        setPanel("bookmarks");
      }
      onChanged?.();
    } catch (err) { toast.error(apiError(err)); }
  };
  const saveBookmark = async (b, patch) => {
    try {
      const saved = await ga.editBookmark(b.id, patch);
      setBookmarks((bs) => bs.map((x) => (x.id === saved.id ? { ...x, ...saved } : x)));
    } catch (err) { toast.error(apiError(err)); }
  };

  // ── search ─────────────────────────────────────────────────────────────────
  const runSearch = async (e) => {
    e?.preventDefault();
    const q = searchQ.trim();
    setActiveSearch(q);
    if (q.length < 2) { setSearchResults(null); return; }
    setSearching(true);
    try {
      let results;
      if (pdf.extractedTextStatus === "done") {
        results = (await ga.searchIn(pdf.id, q)).results;
      } else if (doc) {
        // Not indexed yet (still processing) — search the PDF's own text layer.
        results = [];
        const needle = q.toLowerCase();
        for (let n = 1; n <= doc.numPages && results.length < 200; n++) {
          const tc = await (await doc.getPage(n)).getTextContent();
          const text = tc.items.map((i) => i.str).join(" ");
          const idx = text.toLowerCase().indexOf(needle);
          if (idx >= 0) {
            const count = text.toLowerCase().split(needle).length - 1;
            results.push({ page: n, count, snippet: `${idx > 70 ? "…" : ""}${text.slice(Math.max(0, idx - 70), idx + 90)}…` });
          }
        }
      }
      setSearchResults(results || []);
      if (results?.length) goTo(results[0].page);
    } catch (err) {
      toast.error(apiError(err, "Search failed."));
    } finally {
      setSearching(false);
    }
  };

  // ── fullscreen + keyboard ──────────────────────────────────────────────────
  useEffect(() => {
    const onFs = () => setIsFs(document.fullscreenElement === rootRef.current);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);
  const toggleFs = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else rootRef.current?.requestFullscreen?.().catch(() => toast("Full screen isn't available on this device."));
  };

  useEffect(() => {
    const onKey = (e) => {
      if (hlDialog || lightbox) return;
      const tag = e.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "Escape" && !document.fullscreenElement) { onClose(); }
      else if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); goTo(page + 1); }
      else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); goTo(page - 1); }
      else if ((e.key === "+" || e.key === "=") && !e.metaKey && !e.ctrlKey) zoom(scale + 0.2);
      else if (e.key === "-" && !e.metaKey && !e.ctrlKey) zoom(scale - 0.2);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const hlByPage = useMemo(() => {
    const m = new Map();
    for (const h of highlights) {
      if (!m.has(h.page)) m.set(h.page, []);
      m.get(h.page).push(h);
    }
    return m;
  }, [highlights]);
  const EMPTY = useMemo(() => [], []);

  const pageImages = images?.filter((i) => i.page === page) || [];
  const otherImages = images?.filter((i) => i.page !== page) || [];

  const tabs = [
    { id: "highlights", label: "Highlights", count: highlights.length, icon: "🖍" },
    { id: "bookmarks", label: "Bookmarks", count: bookmarks.length, icon: "🔖" },
    { id: "images", label: "Images", count: pdf.imageCount, icon: "🖼️" },
    { id: "pages", label: "Pages", icon: "📑" },
    { id: "search", label: "Search", icon: "🔍" },
  ];

  return (
    <div ref={rootRef} className="fixed inset-0 z-[960] flex flex-col bg-slate-100 dark:bg-slate-950" role="dialog" aria-modal="true" aria-label={`Reading ${pdf.title}`}>
      {/* Top bar */}
      <div className="flex items-center gap-1 sm:gap-2 px-2 sm:px-3 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex-wrap">
        <button type="button" className={btn.ghost} onClick={onClose} aria-label="Close reader">← <span className="hidden sm:inline">Back</span></button>
        <div className="min-w-0 flex-1 basis-40">
          <p className="text-sm font-bold text-slate-800 dark:text-slate-100 truncate" title={pdf.title}>{pdf.title}</p>
          <p className="text-[11px] text-slate-500 truncate">{sourceLabel(pdf)} · {periodText(pdf)} · {fmtBytes(pdf.fileSize)}</p>
        </div>

        <div className="flex items-center gap-0.5 order-last sm:order-none w-full sm:w-auto justify-between sm:justify-start">
          <div className="flex items-center gap-0.5">
            <button type="button" className={btn.icon} onClick={() => goTo(page - 1)} disabled={page <= 1} aria-label="Previous page">‹</button>
            <form onSubmit={(e) => { e.preventDefault(); goTo(Number(pageInput) || 1); e.target.querySelector("input")?.blur(); }} className="flex items-center gap-1 text-xs text-slate-500">
              <label htmlFor="ga-page-input" className="sr-only">Page number</label>
              <input id="ga-page-input" inputMode="numeric" className="w-11 text-center px-1 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100" value={pageInput} onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ""))} />
              <span>/ {numPages || "…"}</span>
            </form>
            <button type="button" className={btn.icon} onClick={() => goTo(page + 1)} disabled={page >= numPages} aria-label="Next page">›</button>
          </div>
          <div className="flex items-center gap-0.5">
            <button type="button" className={btn.icon} onClick={() => zoom(scale - 0.2)} disabled={scale <= MIN_SCALE} aria-label="Zoom out">−</button>
            <button type="button" className={`${btn.ghost} w-14`} onClick={fitWidth} title="Fit to width">{Math.round(scale * 100)}%</button>
            <button type="button" className={btn.icon} onClick={() => zoom(scale + 0.2)} disabled={scale >= MAX_SCALE} aria-label="Zoom in">+</button>
          </div>
        </div>

        <div className="flex items-center gap-0.5">
          <button type="button" className={`${btn.icon} ${pageBookmark ? "text-sky-600" : ""}`} onClick={toggleBookmark} aria-pressed={!!pageBookmark} title={pageBookmark ? "Remove bookmark" : "Bookmark this page"} aria-label={pageBookmark ? "Remove bookmark from this page" : "Bookmark this page"}>
            {pageBookmark ? "🔖" : "📑"}
          </button>
          <button type="button" className={btn.icon} onClick={() => setPanel((p) => (p === "search" ? null : "search"))} title="Search in PDF" aria-label="Search in PDF">🔍</button>
          <button type="button" className={btn.icon} onClick={() => setPanel((p) => (p ? null : "highlights"))} title="Notes panel" aria-label="Toggle notes panel" aria-pressed={!!panel}>🗒️</button>
          {document.fullscreenEnabled && <button type="button" className={`${btn.icon} hidden sm:inline-flex`} onClick={toggleFs} title={isFs ? "Exit full screen" : "Full screen"} aria-label="Toggle full screen">{isFs ? "🗗" : "⛶"}</button>}
          <button type="button" className={btn.icon} onClick={() => downloadPdf(pdf)} title="Download original PDF" aria-label="Download original PDF">⬇️</button>
          <button type="button" className={`${btn.ghost} text-indigo-700 dark:text-indigo-300`} onClick={() => onAskAi({ kind: "pdf", pdfId: pdf.id, label: pdf.title })} title="Ask AI about this PDF">✨<span className="hidden md:inline"> Ask AI</span></button>
        </div>
      </div>

      {(busy || pdf.processingError) && (
        <div className="px-3 py-1.5 text-[11.5px] bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 border-b border-amber-200/60 dark:border-amber-900" role="status">
          {busy ? `⏳ ${STAGES[stageOf(pdf)]}${pdf.progress?.total > 1 ? ` ${pdf.progress.done}/${pdf.progress.total}` : ""} — you can keep reading. ${pdf.processingError || ""}` : `⚠️ ${pdf.processingError} Retry from the ⋮ menu in the library.`}
        </div>
      )}

      <div className="flex-1 flex min-h-0 relative">
        {/* Pages */}
        <div ref={scrollRef} className="flex-1 overflow-auto overscroll-contain px-2 sm:px-6 py-4" tabIndex={-1}>
          {loadError ? (
            <div className="max-w-md mx-auto mt-16 text-center space-y-3">
              <p className="text-4xl" aria-hidden="true">⚠️</p>
              <p className="font-semibold text-slate-700 dark:text-slate-200">{loadError}</p>
              <button type="button" className={btn.primary} onClick={() => downloadPdf(pdf)}>⬇️ Download PDF</button>
            </div>
          ) : !doc ? (
            <div className="max-w-xs mx-auto mt-20 space-y-3">
              <ProgressBar value={loadPct} label="Opening PDF" />
            </div>
          ) : (
            <div className="space-y-7 pb-10">
              {Array.from({ length: numPages }, (_, i) => i + 1).map((n) => (
                <PageView
                  key={n}
                  doc={doc}
                  pageNumber={n}
                  scale={scale}
                  baseSize={baseSize}
                  near={near.has(n)}
                  highlights={hlByPage.get(n) || EMPTY}
                  searchQuery={activeSearch}
                  onSize={onSize}
                  onHighlightClick={openHighlight}
                  ocr={ocrPages.has(n)}
                  loadLines={loadLines}
                />
              ))}
            </div>
          )}
        </div>

        {/* Side panel — a column on desktop, a sheet over the pages on mobile */}
        {panel && (
          <aside className="absolute inset-x-0 bottom-0 h-[60%] lg:static lg:h-auto lg:w-[340px] flex flex-col bg-white dark:bg-slate-900 border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 shadow-2xl lg:shadow-none rounded-t-2xl lg:rounded-none z-10">
            <div className="flex items-center border-b border-slate-100 dark:border-slate-800 px-1">
              <div className="flex flex-1 overflow-x-auto" role="tablist">
                {tabs.map((t) => (
                  <button key={t.id} type="button" role="tab" aria-selected={panel === t.id} onClick={() => setPanel(t.id)}
                    className={`flex-shrink-0 px-3 py-2.5 text-xs font-bold border-b-2 ${panel === t.id ? "border-amber-500 text-amber-700 dark:text-amber-400" : "border-transparent text-slate-500"}`}>
                    <span aria-hidden="true">{t.icon}</span> {t.label}{t.count ? ` (${t.count})` : ""}
                  </button>
                ))}
              </div>
              <button type="button" className={btn.icon} onClick={() => setPanel(null)} aria-label="Close panel">✕</button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2">
              {panel === "highlights" && (
                <>
                  <button type="button" className={`${btn.secondary} w-full`} onClick={() => setHlDialog({ value: { page, text: "", color: "yellow", category: DEFAULT_CATEGORY, examRelevance: [], note: "" }, editableText: true })}>
                    ＋ Add note to page {page}
                  </button>
                  {highlights.length === 0 ? (
                    <p className="text-[12.5px] text-slate-500 text-center py-6 leading-relaxed">Select any text on a page to highlight it.<br />Your highlights and notes appear here.</p>
                  ) : highlights.map((h) => (
                    <div key={h.id} className={`rounded-xl border-l-4 ${COLORS[h.color]?.bar} bg-slate-50 dark:bg-slate-800/50 p-2.5`}>
                      <button type="button" className="w-full text-left" onClick={() => goTo(h.page)}>
                        <p className="text-[12.5px] text-slate-700 dark:text-slate-200 line-clamp-4">{h.text}</p>
                      </button>
                      {h.note && <p className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-1 italic">📝 {h.note}</p>}
                      <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                        <span className="text-[10px] font-bold text-slate-400">p.{h.page}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 text-slate-500">{h.category}</span>
                        {h.examRelevance?.slice(0, 2).map((e) => <span key={e} className="text-[10px] text-amber-700 dark:text-amber-400">{examName(e)}</span>)}
                        <button type="button" className="ml-auto text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200" onClick={() => openHighlight(h)}>Edit</button>
                      </div>
                    </div>
                  ))}
                </>
              )}

              {panel === "bookmarks" && (
                <>
                  <button type="button" className={`${btn.secondary} w-full`} onClick={toggleBookmark}>{pageBookmark ? `Remove bookmark on page ${page}` : `🔖 Bookmark page ${page}`}</button>
                  {bookmarks.length === 0 ? (
                    <p className="text-[12.5px] text-slate-500 text-center py-6">No bookmarks in this PDF yet.</p>
                  ) : bookmarks.map((b) => (
                    <BookmarkItem key={b.id} b={b} onGo={() => goTo(b.page)} onSave={(patch) => saveBookmark(b, patch)} onRemove={async () => {
                      try { await ga.removeBookmark(b.id); setBookmarks((bs) => bs.filter((x) => x.id !== b.id)); onChanged?.(); } catch (err) { toast.error(apiError(err)); }
                    }} />
                  ))}
                </>
              )}

              {panel === "images" && (
                images === null ? <div className="flex justify-center py-8"><Spinner className="w-6 h-6 text-slate-400" /></div> :
                images.length === 0 ? (
                  <p className="text-[12.5px] text-slate-500 text-center py-6 leading-relaxed">
                    {pdf.imageExtractionStatus === "done" ? "No infographics or photos were found in this PDF." : pdf.imageExtractionStatus === "failed" ? "Images couldn't be extracted from this PDF." : "Images are still being extracted…"}
                  </p>
                ) : (
                  <>
                    {pageImages.length > 0 && <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">On page {page}</p>}
                    <ImageGrid items={pageImages} token={token} onOpen={setLightbox} />
                    {otherImages.length > 0 && <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400 pt-2">All images</p>}
                    <ImageGrid items={otherImages} token={token} onOpen={setLightbox} />
                  </>
                )
              )}

              {panel === "pages" && (
                <div className="grid grid-cols-2 gap-2">
                  {pages.map((p) => (
                    <button key={p.page} type="button" onClick={() => goTo(p.page)} className={`rounded-lg overflow-hidden border text-left ${p.page === page ? "border-amber-500" : "border-slate-200 dark:border-slate-700"}`}>
                      {p.hasThumb && token ? <img src={pageThumbWith(token, pdf.id, p.page)} alt="" loading="lazy" className="w-full" /> : <div className="aspect-[3/4] bg-slate-100 dark:bg-slate-800" />}
                      <span className="block px-1.5 py-1 text-[10px] text-slate-500">
                        Page {p.page} · {p.isPromo ? "advertisement" : p.textStatus === "failed" ? "OCR failed" : p.method === "ocr" ? (p.ocrStatus === "done" ? `OCR${p.ocrConfidence ? ` ${p.ocrConfidence}%` : ""}` : "OCR pending") : p.method === "blank" ? "blank" : "text"}
                      </span>
                    </button>
                  ))}
                  {pages.length === 0 && <p className="col-span-2 text-[12.5px] text-slate-500 text-center py-6">Page previews appear once processing starts.</p>}
                </div>
              )}

              {panel === "search" && (
                <>
                  <form onSubmit={runSearch} className="flex gap-2">
                    <label className="flex-1"><span className="sr-only">Search text in this PDF</span>
                      <input autoFocus className={inputCls} value={searchQ} onChange={(e) => setSearchQ(e.target.value)} placeholder="Find in this PDF…" />
                    </label>
                    <button type="submit" className={btn.primary} disabled={searching}>{searching ? "…" : "Find"}</button>
                  </form>
                  {activeSearch && (
                    <button type="button" className="text-[11px] text-slate-500 underline" onClick={() => { setActiveSearch(""); setSearchQ(""); setSearchResults(null); }}>Clear search</button>
                  )}
                  {searchResults && (searchResults.length === 0 ? (
                    <p className="text-[12.5px] text-slate-500 text-center py-6">No matches for “{activeSearch}”.</p>
                  ) : (
                    <>
                      <p className="text-[11px] text-slate-400">{searchResults.reduce((n, r) => n + r.count, 0)} matches on {searchResults.length} page{searchResults.length > 1 ? "s" : ""}</p>
                      {searchResults.map((r) => (
                        <button key={r.page} type="button" onClick={() => goTo(r.page)} className={`w-full text-left rounded-xl p-2.5 border ${r.page === page ? "border-amber-400 bg-amber-50 dark:bg-amber-950/30" : "border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50"}`}>
                          <p className="text-[10px] font-bold text-slate-400">Page {r.page} · {r.count} match{r.count > 1 ? "es" : ""}</p>
                          <p className="text-[12px] text-slate-600 dark:text-slate-300 line-clamp-3">{r.snippet}</p>
                        </button>
                      ))}
                    </>
                  ))}
                </>
              )}
            </div>
          </aside>
        )}

        {/* Selection toolbar */}
        {sel && !hlDialog && (
          <div className="absolute left-1/2 -translate-x-1/2 bottom-4 z-20 flex items-center gap-1.5 px-2.5 py-2 rounded-2xl bg-slate-900 text-white shadow-2xl max-w-[95vw]" role="toolbar" aria-label="Selection actions">
            <span className="text-[11px] text-slate-300 px-1 hidden sm:inline">Highlight</span>
            {COLOR_IDS.map((c) => (
              <button key={c} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => quickHighlight(c)} aria-label={`Highlight ${COLORS[c].label}`} className={`w-7 h-7 rounded-full ${COLORS[c].dot} border-2 border-white/30 hover:scale-110 transition-transform`} />
            ))}
            <span className="w-px h-5 bg-white/20 mx-0.5" />
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setHlDialog({ value: { ...sel, color: "yellow", category: DEFAULT_CATEGORY, examRelevance: [], note: "" }, editableText: false })} className="text-xs font-semibold px-2 py-1 rounded-lg hover:bg-white/10">📝 Note</button>
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { const t = sel.text; clearSelection(); onAskAi({ kind: "pdf", pdfId: pdf.id, label: pdf.title }, `Explain this news in simple English and give the exam-relevant facts:\n\n"${t.slice(0, 1200)}"`); }} className="text-xs font-semibold px-2 py-1 rounded-lg hover:bg-white/10">✨ Explain</button>
            <button type="button" onClick={clearSelection} aria-label="Dismiss" className="text-xs px-1.5 py-1 rounded-lg hover:bg-white/10">✕</button>
          </div>
        )}
      </div>

      <HighlightDialog
        open={!!hlDialog}
        value={hlDialog?.value}
        editableText={hlDialog?.editableText}
        saving={savingHl}
        onClose={() => setHlDialog(null)}
        onSave={saveHighlight}
        onDelete={removeHighlight}
      />

      {lightbox && (
        <div className="fixed inset-0 z-[985] bg-black/85 flex flex-col" role="dialog" aria-modal="true" aria-label="Image preview" onClick={() => setLightbox(null)}>
          <div className="flex items-center justify-between gap-2 p-3 text-white text-sm" onClick={(e) => e.stopPropagation()}>
            <span>Page {lightbox.page} · {lightbox.width}×{lightbox.height}px · {fmtBytes(lightbox.bytes)}</span>
            <div className="flex gap-2">
              <button type="button" className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold" onClick={() => { goTo(lightbox.page); setLightbox(null); }}>Go to page {lightbox.page}</button>
              <a className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold" href={imageUrlWith(token, lightbox.id)} target="_blank" rel="noreferrer">Open original</a>
              <button type="button" className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold" onClick={() => setLightbox(null)} autoFocus>Close</button>
            </div>
          </div>
          <div className="flex-1 flex items-center justify-center p-4 min-h-0">
            <img src={imageUrlWith(token, lightbox.id)} alt={`Image from page ${lightbox.page}`} className="max-w-full max-h-full object-contain" onClick={(e) => e.stopPropagation()} />
          </div>
        </div>
      )}
    </div>
  );
}

function ImageGrid({ items, token, onOpen }) {
  if (!items.length) return null;
  return (
    <div className="grid grid-cols-2 gap-2">
      {items.map((im) => (
        <button key={im.id} type="button" onClick={() => onOpen(im)} className="group relative rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 aspect-[4/3]">
          <img src={imageUrlWith(token, im.id)} alt={`Image from page ${im.page}`} loading="lazy" className="w-full h-full object-contain" />
          <span className="absolute bottom-1 left-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-black/60 text-white">p.{im.page}</span>
        </button>
      ))}
    </div>
  );
}

function BookmarkItem({ b, onGo, onSave, onRemove }) {
  const [title, setTitle] = useState(b.title);
  const [note, setNote] = useState(b.note || "");
  const [editing, setEditing] = useState(false);
  return (
    <div className="rounded-xl border border-slate-100 dark:border-slate-800 p-2.5 space-y-1.5">
      {editing ? (
        <>
          <input className={inputCls} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} aria-label="Bookmark title" />
          <textarea className={inputCls} rows={2} value={note} maxLength={3000} onChange={(e) => setNote(e.target.value)} placeholder="Note" aria-label="Bookmark note" />
          <div className="flex justify-end gap-1.5">
            <button type="button" className={btn.ghost} onClick={() => { setTitle(b.title); setNote(b.note || ""); setEditing(false); }}>Cancel</button>
            <button type="button" className={btn.primary} onClick={() => { onSave({ title, note }); setEditing(false); }}>Save</button>
          </div>
        </>
      ) : (
        <>
          <button type="button" onClick={onGo} className="w-full text-left">
            <p className="text-[13px] font-semibold text-slate-800 dark:text-slate-100">🔖 {b.title}</p>
            <p className="text-[10px] font-bold text-slate-400">Page {b.page}</p>
            {b.note && <p className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5">{b.note}</p>}
          </button>
          <div className="flex justify-end gap-1">
            <button type="button" className={btn.ghost} onClick={() => setEditing(true)}>Edit</button>
            <button type="button" className={`${btn.ghost} text-red-600`} onClick={onRemove}>Remove</button>
          </div>
        </>
      )}
    </div>
  );
}
