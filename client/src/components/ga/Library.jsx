import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import ConfirmModal from "../ConfirmModal";
import useConfirm from "../../hooks/useConfirm";
import { downloadPdf, downloadZip, ga } from "./gaApi";
import { MONTHS, SOURCES, apiError, fmtBytes, groupLibrary, isProcessing, monthLabel, sourceLabel } from "./gaModel";
import { ActionMenu, Chip, EmptyState, ProgressBar, SkeletonRows, StatusPill, TypeBadge, btn, inputCls, useDebounced } from "./ui";

const PAGE = 60;
const EMPTY_FILTERS = { q: "", sources: [], type: "", year: "", month: "", from: "", to: "", highlighted: false, bookmarked: false, sort: "latest" };

function Checkbox({ checked, indeterminate, onChange, label }) {
  const ref = useRef(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = !!indeterminate && !checked; }, [indeterminate, checked]);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      checked={checked}
      onChange={onChange}
      onClick={(e) => e.stopPropagation()}
      className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-amber-600 focus:ring-amber-400 cursor-pointer flex-shrink-0"
    />
  );
}

function PdfRow({ pdf, nested, checked, onCheck, onOpen, menu }) {
  return (
    <div className={`flex items-center gap-2.5 sm:gap-3 py-2.5 pr-1 ${nested ? "pl-2 sm:pl-3" : "pl-1"} rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/40 group`}>
      <Checkbox checked={checked} onChange={(e) => onCheck(e.target.checked)} label={`Select ${pdf.title}`} />
      <button type="button" onClick={() => onOpen(pdf)} className="flex-1 min-w-0 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded-lg">
        <div className="flex items-center gap-1.5 flex-wrap">
          <TypeBadge type={pdf.type} />
          <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">{sourceLabel(pdf)}</span>
          <StatusPill pdf={pdf} />
        </div>
        <p className="text-[13.5px] font-semibold text-slate-800 dark:text-slate-100 leading-snug mt-0.5 line-clamp-2 group-hover:text-amber-700 dark:group-hover:text-amber-400">{pdf.title}</p>
        <p className="text-[11px] text-slate-400 mt-0.5">
          {[pdf.pageCount ? `${pdf.pageCount} pages` : null, fmtBytes(pdf.fileSize), pdf.topicCount ? `${pdf.topicCount} topics` : null, pdf.imageCount ? `${pdf.imageCount} images` : null].filter(Boolean).join(" · ")}
          {pdf.promoPages?.length > 0 && <span> · {pdf.promoPages.length} ad page{pdf.promoPages.length > 1 ? "s" : ""} skipped</span>}
          {pdf.highlightCount > 0 && <span className="ml-1.5 text-yellow-600 dark:text-yellow-400">🖍 {pdf.highlightCount}</span>}
          {pdf.bookmarkCount > 0 && <span className="ml-1.5 text-sky-600 dark:text-sky-400">🔖 {pdf.bookmarkCount}</span>}
        </p>
        {pdf.processingError && <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">{pdf.processingError}</p>}
      </button>
      <button type="button" className={`${btn.icon} hidden sm:inline-flex`} onClick={() => downloadPdf(pdf)} title="Download PDF" aria-label={`Download ${pdf.title}`}>⬇️</button>
      <ActionMenu items={menu} label={`Actions for ${pdf.title}`} />
    </div>
  );
}

export default function Library({ refreshKey, onOpen, onUpload, onEdit, onReplace, onAskAi, onChanged, onViewTopics, initialFilters }) {
  const [filters, setFilters] = useState({ ...EMPTY_FILTERS, ...initialFilters });
  const [showFilters, setShowFilters] = useState(false);
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [years, setYears] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [expanded, setExpanded] = useState(() => new Set());
  const [selected, setSelected] = useState(() => new Map()); // id -> pdf
  const [zip, setZip] = useState(null); // { phase, loaded, total, label }
  const { confirm, confirmProps } = useConfirm();
  const firstLoad = useRef(true);

  useEffect(() => { if (initialFilters) setFilters((f) => ({ ...f, ...initialFilters })); }, [initialFilters]);

  const q = useDebounced(filters.q, 350);
  const params = useMemo(() => {
    const p = { sort: filters.sort };
    if (q.trim()) p.q = q.trim();
    if (filters.sources.length) p.source = filters.sources.join(",");
    if (filters.type) p.type = filters.type;
    if (filters.year) p.year = filters.year;
    if (filters.month) p.month = filters.month;
    if (filters.from) p.from = filters.from;
    if (filters.to) p.to = filters.to;
    if (filters.highlighted) p.highlighted = true;
    if (filters.bookmarked) p.bookmarked = true;
    return p;
  }, [q, filters.sources, filters.type, filters.year, filters.month, filters.from, filters.to, filters.highlighted, filters.bookmarked, filters.sort]);

  const load = useCallback(async ({ append = false, silent = false, limit = PAGE } = {}) => {
    if (append) setLoadingMore(true); else if (!silent) setLoading(true);
    try {
      const data = await ga.list({ ...params, skip: append ? items.length : 0, limit });
      setItems((prev) => (append ? [...prev, ...data.items] : data.items));
      setTotal(data.total);
      setHasMore(data.hasMore);
      setYears(data.years || []);
      if (!append && firstLoad.current && data.items.length) {
        firstLoad.current = false;
        setExpanded(new Set([`${data.items[0].year}-${String(data.items[0].month).padStart(2, "0")}`]));
      }
    } catch (err) {
      if (!silent) toast.error(apiError(err, "Couldn't load your PDFs."));
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [params, items.length]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [params, refreshKey]);

  // While anything is still being extracted, refresh quietly so the status
  // pills flip to "Searchable" on their own.
  const anyProcessing = items.some(isProcessing);
  useEffect(() => {
    if (!anyProcessing) return undefined;
    const t = setInterval(() => load({ silent: true, limit: Math.max(items.length, PAGE) }), 4000);
    return () => clearInterval(t);
  }, [anyProcessing, load, items.length]);
  const wasProcessing = useRef(false);
  useEffect(() => {
    if (wasProcessing.current && !anyProcessing) onChanged?.();
    wasProcessing.current = anyProcessing;
  }, [anyProcessing, onChanged]);

  const groups = useMemo(() => groupLibrary(items, filters.sort), [items, filters.sort]);
  const byYear = useMemo(() => {
    const m = new Map();
    for (const g of groups) {
      if (!m.has(g.year)) m.set(g.year, []);
      m.get(g.year).push(g);
    }
    return [...m.entries()];
  }, [groups]);

  const toggle = (key) => setExpanded((s) => { const n = new Set(s); n.has(key) ? n.delete(key) : n.add(key); return n; });
  const expandAll = () => setExpanded(new Set(groups.map((g) => g.key)));
  const collapseAll = () => setExpanded(new Set());

  const setSel = (pdfs, on) => setSelected((s) => {
    const n = new Map(s);
    for (const p of pdfs) on ? n.set(p.id, p) : n.delete(p.id);
    return n;
  });
  const allSelected = items.length > 0 && items.every((p) => selected.has(p.id));
  const someSelected = items.some((p) => selected.has(p.id));

  const zipDownload = async (pdfs, name) => {
    if (!pdfs.length) { toast("Nothing to download here."); return; }
    if (pdfs.length === 1) { downloadPdf(pdfs[0]); return; }
    setZip({ phase: "preparing", loaded: 0, total: 0, label: name });
    try {
      await downloadZip(pdfs, name, (p) => setZip((z) => ({ ...z, ...p })));
      setTimeout(() => setZip(null), 1200);
    } catch (err) {
      setZip(null);
      let msg = apiError(err, "Couldn't build the ZIP.");
      if (err?.response?.data instanceof Blob) {
        try { msg = JSON.parse(await err.response.data.text()).detail || msg; } catch { /* keep generic */ }
      }
      toast.error(msg);
    }
  };

  const askDelete = (pdf) => {
    const extra = [pdf.highlightCount ? `${pdf.highlightCount} highlight${pdf.highlightCount > 1 ? "s" : ""}` : "", pdf.bookmarkCount ? `${pdf.bookmarkCount} bookmark${pdf.bookmarkCount > 1 ? "s" : ""}` : ""].filter(Boolean).join(" and ");
    confirm({
      title: `Delete “${pdf.title}”?`,
      message: `This permanently removes the original PDF, its extracted text and images${extra ? `, and your ${extra} on it` : ""}. This can't be undone.`,
      confirmLabel: "Delete PDF",
      onConfirm: async () => {
        try {
          await ga.remove(pdf.id);
          setItems((xs) => xs.filter((x) => x.id !== pdf.id));
          setTotal((t) => t - 1);
          setSel([pdf], false);
          toast.success("PDF deleted");
          onChanged?.();
        } catch (err) {
          toast.error(apiError(err, "Couldn't delete the PDF."));
        }
      },
    });
  };

  const retry = async (pdf, mode, msg) => {
    try { await ga.reprocess(pdf.id, mode); toast.success(msg); load({ silent: true, limit: Math.max(items.length, PAGE) }); }
    catch (err) { toast.error(apiError(err)); }
  };

  const pdfMenu = (pdf) => [
    { icon: "📖", label: "Open", onClick: () => onOpen(pdf) },
    { icon: "✏️", label: "Edit details", onClick: () => onEdit(pdf) },
    { icon: "🔁", label: "Replace PDF", onClick: () => onReplace(pdf) },
    { icon: "⬇️", label: "Download", onClick: () => downloadPdf(pdf) },
    { icon: "✨", label: "Ask AI about this PDF", onClick: () => onAskAi({ kind: "pdf", pdfId: pdf.id, label: pdf.title }) },
    !isProcessing(pdf) && pdf.extractedTextStatus === "done" && { icon: "🧩", label: "View topics", onClick: () => onViewTopics(pdf) },
    "divider",
    { icon: "♻️", label: "Retry OCR", disabled: isProcessing(pdf) && pdf.processingStatus !== "waiting", onClick: () => retry(pdf, "ocr", "Retrying OCR…") },
    { icon: "📄", label: "Retry extraction", disabled: isProcessing(pdf) && pdf.processingStatus !== "waiting", onClick: () => retry(pdf, "extract", "Retrying extraction…") },
    { icon: "🏷️", label: "Retry categorising", disabled: isProcessing(pdf) && pdf.processingStatus !== "waiting", onClick: () => retry(pdf, "categorize", "Categorising again…") },
    "divider",
    { icon: "🗑", label: "Delete", danger: true, onClick: () => askDelete(pdf) },
  ];

  const activeFilterCount = filters.sources.length + (filters.type ? 1 : 0) + (filters.year ? 1 : 0) + (filters.month ? 1 : 0) + (filters.from || filters.to ? 1 : 0) + (filters.highlighted ? 1 : 0) + (filters.bookmarked ? 1 : 0);
  const filtered = activeFilterCount > 0 || !!q.trim();
  const selBytes = [...selected.values()].reduce((n, p) => n + (p.fileSize || 0), 0);
  const setF = (k, v) => setFilters((f) => ({ ...f, [k]: v }));

  return (
    <div className="space-y-4">
      {/* Search + filter bar */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-3 sm:p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2">
          <label className="relative flex-1">
            <span className="sr-only">Search PDFs</span>
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true">🔍</span>
            <input className={`${inputCls} pl-9`} value={filters.q} onChange={(e) => setF("q", e.target.value)} placeholder="Search title, source, month, text inside PDFs, notes…" />
          </label>
          <div className="flex gap-2">
            <select aria-label="Sort" className={`${inputCls} sm:w-40`} value={filters.sort} onChange={(e) => setF("sort", e.target.value)}>
              <option value="latest">Latest first</option>
              <option value="oldest">Oldest first</option>
              <option value="source">By source</option>
              <option value="alpha">Alphabetical</option>
            </select>
            <button type="button" className={btn.secondary} onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters}>
              Filters{activeFilterCount ? ` (${activeFilterCount})` : ""}
            </button>
          </div>
        </div>

        {showFilters && (
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap gap-1.5 items-center">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-400 w-14">Source</span>
              {SOURCES.map((s) => (
                <Chip key={s} active={filters.sources.includes(s)} onClick={() => setF("sources", filters.sources.includes(s) ? filters.sources.filter((x) => x !== s) : [...filters.sources, s])}>{s}</Chip>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5 items-center">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-400 w-14">Type</span>
              <Chip active={!filters.type} onClick={() => setF("type", "")}>All</Chip>
              <Chip active={filters.type === "monthly"} onClick={() => setF("type", "monthly")}>Monthly</Chip>
              <Chip active={filters.type === "weekly"} onClick={() => setF("type", "weekly")}>Weekly</Chip>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <select aria-label="Year" className={inputCls} value={filters.year} onChange={(e) => setF("year", e.target.value)}>
                <option value="">All years</option>
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
              <select aria-label="Month" className={inputCls} value={filters.month} onChange={(e) => setF("month", e.target.value)}>
                <option value="">All months</option>
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
              <label className="block">
                <span className="sr-only">From date</span>
                <input type="date" className={inputCls} value={filters.from} onChange={(e) => setF("from", e.target.value)} title="From date" />
              </label>
              <label className="block">
                <span className="sr-only">To date</span>
                <input type="date" className={inputCls} value={filters.to} min={filters.from || undefined} onChange={(e) => setF("to", e.target.value)} title="To date" />
              </label>
            </div>
            <div className="flex flex-wrap gap-1.5 items-center">
              <Chip active={filters.highlighted} onClick={() => setF("highlighted", !filters.highlighted)}>🖍 Highlighted only</Chip>
              <Chip active={filters.bookmarked} onClick={() => setF("bookmarked", !filters.bookmarked)}>🔖 Bookmarked only</Chip>
              {(activeFilterCount > 0 || filters.q) && (
                <button type="button" className={`${btn.ghost} ml-auto`} onClick={() => setFilters({ ...EMPTY_FILTERS, sort: filters.sort })}>✕ Clear filters</button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Toolbar */}
      {items.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer">
            <Checkbox checked={allSelected} indeterminate={someSelected} onChange={(e) => setSel(items, e.target.checked)} label="Select all loaded PDFs" />
            Select all
          </label>
          <span className="text-xs text-slate-400">{total} PDF{total === 1 ? "" : "s"}{filtered ? " match" : ""}</span>
          <div className="ml-auto flex gap-1">
            <button type="button" className={btn.ghost} onClick={expandAll}>⊞ Expand all</button>
            <button type="button" className={btn.ghost} onClick={collapseAll}>⊟ Collapse all</button>
          </div>
        </div>
      )}

      {selected.size > 0 && (
        <div className="sticky top-2 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/95 dark:bg-amber-950/80 backdrop-blur px-3 py-2 shadow-sm">
          <span className="text-sm font-semibold text-amber-900 dark:text-amber-200">{selected.size} selected · {fmtBytes(selBytes)}</span>
          <div className="ml-auto flex gap-2">
            <button type="button" className={btn.primary} disabled={!!zip} onClick={() => zipDownload([...selected.values()], selected.size === 1 ? "pdf" : `current-affairs-${selected.size}-pdfs`)}>
              ⬇️ Download selected{selected.size > 1 ? " (ZIP)" : ""}
            </button>
            <button type="button" className={btn.secondary} onClick={() => setSelected(new Map())}>Clear</button>
          </div>
        </div>
      )}

      {zip && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3" role="status" aria-live="polite">
          {zip.phase === "preparing" && <p className="text-sm text-slate-600 dark:text-slate-300">📦 Preparing ZIP “{zip.label}”…</p>}
          {zip.phase === "downloading" && <ProgressBar value={zip.total ? (zip.loaded / zip.total) * 100 : 0} label={`Downloading ZIP · ${fmtBytes(zip.loaded)} of ${fmtBytes(zip.total)}`} />}
          {zip.phase === "done" && <p className="text-sm text-emerald-700 dark:text-emerald-400">✅ ZIP saved</p>}
          {zip.phase === "handed-off" && <p className="text-sm text-slate-600 dark:text-slate-300">📦 Large ZIP ({fmtBytes(zip.total)}) — your browser is downloading it; check its downloads bar for progress.</p>}
        </div>
      )}

      {/* Hierarchy */}
      {loading ? (
        <SkeletonRows rows={5} />
      ) : items.length === 0 ? (
        filtered ? (
          <EmptyState icon="🔎" title="No PDFs match these filters" action={<button type="button" className={btn.secondary} onClick={() => setFilters({ ...EMPTY_FILTERS, sort: filters.sort })}>Clear filters</button>}>
            Try a different search or remove a filter.
          </EmptyState>
        ) : (
          <EmptyState icon="📰" title="No current affairs PDFs yet" action={<button type="button" className={btn.primary} onClick={() => onUpload()}>⬆️ Upload your first PDF</button>}>
            Upload weekly or monthly PDFs from Adda247, Oliveboard, Unicorn or any other source. They're organised by month and week automatically.
          </EmptyState>
        )
      ) : (
        <div className="space-y-5">
          {byYear.map(([year, months]) => (
            <section key={year} aria-label={String(year)} className="space-y-2">
              <h3 className="text-xs font-black uppercase tracking-[0.2em] text-slate-400 px-1">{year}</h3>
              {months.map((g) => {
                const open = expanded.has(g.key);
                const weeklyPdfs = g.weeks.flatMap((w) => w.items);
                const monthSelected = g.all.every((p) => selected.has(p.id));
                const monthPartly = g.all.some((p) => selected.has(p.id));
                const label = monthLabel(g.year, g.month);
                const slug = `${MONTHS[g.month - 1]}-${g.year}`;
                return (
                  <div key={g.key} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-hidden">
                    <div className="flex items-center gap-2 sm:gap-3 px-3 sm:px-4 py-3 bg-slate-50/70 dark:bg-slate-800/30">
                      <Checkbox checked={monthSelected} indeterminate={monthPartly} onChange={(e) => setSel(g.all, e.target.checked)} label={`Select all PDFs in ${label}`} />
                      <button type="button" onClick={() => toggle(g.key)} aria-expanded={open} className="flex-1 min-w-0 flex items-center gap-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 rounded-lg">
                        <span className={`text-slate-400 transition-transform ${open ? "rotate-90" : ""}`} aria-hidden="true">▶</span>
                        <span className="text-base font-bold text-slate-800 dark:text-slate-100">{label}</span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {[g.monthly.length ? `${g.monthly.length} monthly` : null, weeklyPdfs.length ? `${weeklyPdfs.length} weekly` : null].filter(Boolean).join(" · ")}
                        </span>
                      </button>
                      <ActionMenu
                        label={`Actions for ${label}`}
                        items={[
                          { icon: "⬇️", label: `Download monthly PDF${g.monthly.length > 1 ? "s" : ""}`, disabled: !g.monthly.length, onClick: () => zipDownload(g.monthly, `${slug}_Monthly`) },
                          { icon: "📦", label: "Download all weekly PDFs", disabled: !weeklyPdfs.length, onClick: () => zipDownload(weeklyPdfs, `${slug}_Weekly`) },
                          { icon: "🗂️", label: "Download entire month", onClick: () => zipDownload(g.all, `${slug}_All`) },
                          "divider",
                          { icon: "✨", label: "Ask AI about this month", onClick: () => onAskAi({ kind: "month", year: g.year, month: g.month, label }) },
                          { icon: "⬆️", label: "Upload PDF to this month", onClick: () => onUpload({ year: g.year, month: g.month }) },
                        ]}
                      />
                    </div>

                    {open && (
                      <div className="px-2 sm:px-3 py-2 space-y-1">
                        {g.monthly.map((p) => <PdfRow key={p.id} pdf={p} checked={selected.has(p.id)} onCheck={(on) => setSel([p], on)} onOpen={onOpen} menu={pdfMenu(p)} />)}
                        {g.weeks.map((w) => {
                          const wSel = w.items.every((p) => selected.has(p.id));
                          return (
                            <div key={w.key} className="rounded-xl border border-slate-100 dark:border-slate-800/80">
                              <div className="flex items-center gap-2 px-2 sm:px-3 py-1.5 border-b border-slate-100 dark:border-slate-800/80">
                                <Checkbox checked={wSel} indeterminate={w.items.some((p) => selected.has(p.id))} onChange={(e) => setSel(w.items, e.target.checked)} label={`Select ${w.label}`} />
                                <span className="text-[13px] font-bold text-sky-800 dark:text-sky-300">{w.label}</span>
                                {w.items.length > 1 && <span className="text-[11px] text-slate-400">{w.items.length} sources</span>}
                                <div className="ml-auto flex items-center">
                                  {w.items.length > 1 && (
                                    <button type="button" className={btn.ghost} onClick={() => zipDownload(w.items, `${slug}_Week-${w.week}`)} title="Download the entire week">⬇️ Week</button>
                                  )}
                                  <button type="button" className={btn.ghost} onClick={() => onAskAi({ kind: "pdfs", pdfIds: w.items.map((p) => p.id), label: `${w.label}, ${label}` })} title="Ask AI about this week">✨ Ask</button>
                                </div>
                              </div>
                              <div className="px-1">
                                {w.items.map((p) => <PdfRow key={p.id} pdf={p} nested checked={selected.has(p.id)} onCheck={(on) => setSel([p], on)} onOpen={onOpen} menu={pdfMenu(p)} />)}
                              </div>
                            </div>
                          );
                        })}
                        {!g.monthly.length && !g.weeks.length && <p className="text-sm text-slate-400 px-2 py-3">Nothing here.</p>}
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          ))}
          {hasMore && (
            <div className="text-center">
              <button type="button" className={btn.secondary} disabled={loadingMore} onClick={() => load({ append: true })}>
                {loadingMore ? "Loading…" : `Load older (${total - items.length} more)`}
              </button>
            </div>
          )}
        </div>
      )}

      <div className="contents"><ConfirmModal {...confirmProps} /></div>
    </div>
  );
}
