import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import ConfirmModal from "../ConfirmModal";
import useConfirm from "../../hooks/useConfirm";
import { ga } from "./gaApi";
import { CATEGORIES, COLORS, COLOR_IDS, EXAMS, MONTHS, SOURCES, apiError, examName } from "./gaModel";
import HighlightDialog from "./HighlightDialog";
import { Chip, EmptyState, SkeletonRows, TypeBadge, btn, inputCls, useDebounced } from "./ui";

const PAGE = 30;
const EMPTY = { q: "", year: "", month: "", source: "", category: "", exam: "", color: "" };

export default function HighlightsView({ refreshKey, onOpen, onChanged, years = [] }) {
  const [f, setF] = useState(EMPTY);
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [edit, setEdit] = useState(null);
  const [saving, setSaving] = useState(false);
  const { confirm, confirmProps } = useConfirm();
  const q = useDebounced(f.q, 350);

  const params = useCallback((skip) => {
    const p = { skip, limit: PAGE };
    if (q.trim()) p.q = q.trim();
    for (const k of ["year", "month", "source", "category", "exam", "color"]) if (f[k]) p[k] = f[k];
    return p;
  }, [q, f]);

  const load = useCallback(async (append = false) => {
    if (!append) setLoading(true);
    try {
      const d = await ga.highlights(params(append ? items.length : 0));
      setItems((xs) => (append ? [...xs, ...d.items] : d.items));
      setTotal(d.total);
      setHasMore(d.hasMore);
    } catch (err) {
      toast.error(apiError(err, "Couldn't load highlights."));
    } finally {
      setLoading(false);
    }
  }, [params, items.length]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [q, f.year, f.month, f.source, f.category, f.exam, f.color, refreshKey]);

  const save = async (v) => {
    setSaving(true);
    try {
      const saved = await ga.editHighlight(v.id, { color: v.color, category: v.category, examRelevance: v.examRelevance, note: v.note, text: v.text });
      setItems((xs) => xs.map((x) => (x.id === saved.id ? saved : x)));
      setEdit(null);
      toast.success("Highlight updated");
    } catch (err) { toast.error(apiError(err)); } finally { setSaving(false); }
  };
  const remove = (h) => confirm({
    title: "Remove this highlight?",
    message: "The highlight and its note will be deleted. The PDF isn't affected.",
    confirmLabel: "Remove",
    onConfirm: async () => {
      try {
        await ga.removeHighlight(h.id);
        setItems((xs) => xs.filter((x) => x.id !== h.id));
        setTotal((t) => t - 1);
        setEdit(null);
        onChanged?.();
      } catch (err) { toast.error(apiError(err)); }
    },
  });

  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const filtered = Object.entries(f).some(([, v]) => v);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-3 sm:p-4 space-y-3">
        <label className="relative block">
          <span className="sr-only">Search highlights</span>
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true">🔍</span>
          <input className={`${inputCls} pl-9`} value={f.q} onChange={(e) => set("q", e.target.value)} placeholder="Search highlighted text, notes or PDF title…" />
        </label>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <select aria-label="Year" className={inputCls} value={f.year} onChange={(e) => set("year", e.target.value)}>
            <option value="">All years</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          <select aria-label="Month" className={inputCls} value={f.month} onChange={(e) => set("month", e.target.value)}>
            <option value="">All months</option>
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
          <select aria-label="Source" className={inputCls} value={f.source} onChange={(e) => set("source", e.target.value)}>
            <option value="">All sources</option>
            {SOURCES.map((s) => <option key={s}>{s}</option>)}
          </select>
          <select aria-label="Category" className={inputCls} value={f.category} onChange={(e) => set("category", e.target.value)}>
            <option value="">All categories</option>
            {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
          <select aria-label="Exam" className={`${inputCls} col-span-2 sm:col-span-1`} value={f.exam} onChange={(e) => set("exam", e.target.value)}>
            <option value="">All exams</option>
            {EXAMS.filter((e) => e.id !== "other").map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Chip active={!f.color} onClick={() => set("color", "")}>All colours</Chip>
          {COLOR_IDS.map((c) => (
            <Chip key={c} active={f.color === c} onClick={() => set("color", f.color === c ? "" : c)}>
              <span className={`inline-block w-2.5 h-2.5 rounded-full ${COLORS[c].dot} mr-1 align-middle`} aria-hidden="true" />{COLORS[c].label}
            </Chip>
          ))}
          {filtered && <button type="button" className={`${btn.ghost} ml-auto`} onClick={() => setF(EMPTY)}>✕ Clear filters</button>}
        </div>
      </div>

      {loading ? <SkeletonRows rows={4} /> : items.length === 0 ? (
        filtered ? <EmptyState icon="🔎" title="No highlights match">Try removing a filter.</EmptyState> : (
          <EmptyState icon="🖍" title="No highlights yet">Open any PDF from the library and select text to highlight it. Highlights are saved to your account and show up here.</EmptyState>
        )
      ) : (
        <>
          <p className="text-xs text-slate-400 px-1">{total} highlight{total === 1 ? "" : "s"}</p>
          <div className="grid gap-3 md:grid-cols-2">
            {items.map((h) => (
              <article key={h.id} className={`rounded-2xl border border-slate-200 dark:border-slate-800 border-l-[5px] ${COLORS[h.color]?.bar} bg-white dark:bg-slate-900/60 p-4 flex flex-col gap-2`}>
                <p className="text-[14px] leading-relaxed text-slate-800 dark:text-slate-100 whitespace-pre-line">{h.text}</p>
                {h.note && <p className="text-[12.5px] text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 rounded-lg px-2.5 py-1.5">📝 {h.note}</p>}
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className={`px-2 py-0.5 rounded-full font-semibold ${COLORS[h.color]?.chip}`}>{h.category}</span>
                  {h.examRelevance?.map((e) => <span key={e} className="px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 font-semibold">{examName(e)}</span>)}
                </div>
                <div className="mt-auto pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-semibold text-slate-700 dark:text-slate-200 truncate" title={h.pdfTitle}>{h.pdfTitle}</p>
                    <p className="text-[11px] text-slate-400 flex items-center gap-1.5 flex-wrap">
                      <TypeBadge type={h.type} /> {h.sourceName || h.source} · {h.periodLabel} · page {h.page}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    <button type="button" className={btn.ghost} onClick={() => onOpen({ id: h.pdfId }, h.page)}>📖 Open p.{h.page}</button>
                    <button type="button" className={btn.ghost} onClick={() => setEdit(h)}>Edit</button>
                    <button type="button" className={`${btn.ghost} text-red-600 dark:text-red-400`} onClick={() => remove(h)} aria-label="Remove highlight">🗑</button>
                  </div>
                </div>
              </article>
            ))}
          </div>
          {hasMore && <div className="text-center"><button type="button" className={btn.secondary} onClick={() => load(true)}>Load more</button></div>}
        </>
      )}

      <HighlightDialog open={!!edit} value={edit} saving={saving} onClose={() => setEdit(null)} onSave={save} onDelete={remove} />
      <div className="contents"><ConfirmModal {...confirmProps} /></div>
    </div>
  );
}
