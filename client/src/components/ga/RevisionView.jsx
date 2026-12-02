import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { ga } from "./gaApi";
import { COLORS, EXAMS, MONTHS, SOURCES, apiError, examName } from "./gaModel";
import { EmptyState, SkeletonRows, btn, inputCls } from "./ui";

// Everything highlighted, grouped by category, readable straight through
// without opening a PDF.
export default function RevisionView({ refreshKey, onOpen, years = [] }) {
  const [f, setF] = useState({ exam: "", category: "", year: "", month: "", source: "" });
  const [items, setItems] = useState(null);
  const [total, setTotal] = useState(0);
  const [hide, setHide] = useState(false);
  const [done, setDone] = useState(() => new Set());
  const load = async (append) => {
    try {
      const p = { limit: 200, skip: append ? items.length : 0 };
      for (const [k, v] of Object.entries(f)) if (v && k !== "category") p[k] = v;
      const d = await ga.highlights(p);
      setItems((x) => (append ? [...x, ...d.items] : d.items));
      setTotal(d.total);
    } catch (err) { setItems([]); toast.error(apiError(err)); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setItems(null); load(false); }, [f.exam, f.year, f.month, f.source, refreshKey]);
  const groups = useMemo(() => {
    const m = new Map();
    for (const h of items || []) { if (!m.has(h.category)) m.set(h.category, []); m.get(h.category).push(h); }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [items]);
  const shown = f.category ? groups.filter(([c]) => c === f.category) : groups;
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const toggle = (id) => setDone((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-3 sm:p-4 space-y-2">
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <select aria-label="Exam" className={inputCls} value={f.exam} onChange={set("exam")}><option value="">All exams</option>{EXAMS.filter((e) => e.id !== "other").map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select>
          <select aria-label="Category" className={inputCls} value={f.category} onChange={set("category")}><option value="">All categories</option>{groups.map(([c, x]) => <option key={c} value={c}>{c} ({x.length})</option>)}</select>
          <select aria-label="Year" className={inputCls} value={f.year} onChange={set("year")}><option value="">All years</option>{years.map((y) => <option key={y}>{y}</option>)}</select>
          <select aria-label="Month" className={inputCls} value={f.month} onChange={set("month")}><option value="">All months</option>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
          <select aria-label="Source" className={inputCls} value={f.source} onChange={set("source")}><option value="">All sources</option>{SOURCES.map((x) => <option key={x}>{x}</option>)}</select>
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300"><input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} /> Hide what I've ticked off ({done.size})</label>
      </div>
      {items === null ? <SkeletonRows rows={4} /> : !items.length ? (
        <EmptyState icon="🔁" title="Nothing to revise yet">Highlight topics, or text in a PDF, and they collect here for revision.</EmptyState>
      ) : (
        <>
          {shown.map(([c, xs]) => (
            <section key={c} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4">
              <h3 className="text-sm font-black text-slate-800 dark:text-slate-100 mb-2">{c} <span className="text-slate-400 font-semibold">({xs.length})</span></h3>
              <ul className="space-y-2">
                {xs.filter((h) => !hide || !done.has(h.id)).map((h) => (
                  <li key={h.id} className={`flex gap-2.5 border-l-4 pl-3 ${COLORS[h.color]?.bar} ${done.has(h.id) ? "opacity-50" : ""}`}>
                    <input type="checkbox" className="mt-1" checked={done.has(h.id)} onChange={() => toggle(h.id)} aria-label="Revised" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[14.5px] leading-relaxed text-slate-800 dark:text-slate-100">{h.text}</p>
                      {h.note && <p className="text-[12.5px] text-slate-500 italic">📝 {h.note}</p>}
                      <p className="text-[11px] text-slate-400">{h.sourceName || h.source} · {h.periodLabel} · {h.examRelevance?.map(examName).join(", ")}
                        <button type="button" className="ml-2 underline" onClick={() => onOpen({ id: h.pdfId }, h.page)}>page {h.page}</button></p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {items.length < total && <div className="text-center"><button type="button" className={btn.secondary} onClick={() => load(true)}>Load more</button></div>}
        </>
      )}
    </div>
  );
}
