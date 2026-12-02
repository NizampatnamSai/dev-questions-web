import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { ga, mediaToken } from "./gaApi";
import { CATEGORIES, EXAMS, MONTHS, PRIORITIES, RATED_EXAMS, SOURCES, apiError } from "./gaModel";
import RecordCard from "./RecordCard";
import { Chip, EmptyState, SkeletonRows, btn, inputCls, useDebounced } from "./ui";

const PAGE = 30;
const EMPTY = { q: "", category: "", priority: "", source: "", year: "", month: "", from: "", to: "", pdfId: "", pdfTitle: "", highlighted: false, sort: "priority" };

export default function RecordsView({ refreshKey, preset, onOpen, onChanged, years = [] }) {
  const [f, setF] = useState({ ...EMPTY, ...preset });
  const [exam, setExam] = useState(() => { const e = localStorage.getItem("ga.exam"); return RATED_EXAMS.includes(e) ? e : "ibps-po"; });
  const [data, setData] = useState(null); // { items, total, hasMore, understood }
  const [counts, setCounts] = useState({});
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [token, setToken] = useState(null);
  const seq = useRef(0);
  const q = useDebounced(f.q, 350);

  useEffect(() => { mediaToken().then(setToken).catch(() => {}); }, []);
  useEffect(() => { localStorage.setItem("ga.exam", exam); }, [exam]);

  const fetchPage = useCallback((skip) => {
    const p = { exam, sort: f.sort, skip, limit: PAGE };
    if (q.trim()) p.q = q.trim();
    for (const k of ["category", "priority", "source", "year", "month", "from", "to", "pdfId"]) if (f[k]) p[k] = f[k];
    if (f.highlighted) p.highlighted = true;
    return ga.records(p);
  }, [q, exam, f]);

  useEffect(() => {
    const mine = ++seq.current;
    setLoading(true);
    fetchPage(0).then((d) => { if (mine === seq.current) { setData(d); setCounts(d.categoryCounts || {}); } })
      .catch((err) => toast.error(apiError(err, "Couldn't load topics.")))
      .finally(() => mine === seq.current && setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, exam, f.category, f.priority, f.source, f.year, f.month, f.from, f.to, f.pdfId, f.highlighted, f.sort, refreshKey]);

  const loadMore = async () => {
    setMore(true);
    try { const d = await fetchPage(data.items.length); setData((x) => ({ ...d, items: [...x.items, ...d.items] })); }
    catch (err) { toast.error(apiError(err)); } finally { setMore(false); }
  };
  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const change = (r) => { setData((d) => ({ ...d, items: d.items.map((x) => (x.id === r.id ? r : x)) })); onChanged?.(); };
  const filtered = !!(f.q || f.category || f.priority || f.source || f.year || f.month || f.from || f.to || f.pdfId || f.highlighted);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-3 sm:p-4 space-y-3">
        {f.pdfId && <p className="text-[12px] text-slate-600 dark:text-slate-300">Topics from <strong>{f.pdfTitle}</strong> <button type="button" className={btn.ghost} onClick={() => setF((s) => ({ ...s, pdfId: "", pdfTitle: "" }))}>Show all PDFs</button></p>}
        <div className="flex flex-col sm:flex-row gap-2">
          <input className={`${inputCls} flex-1`} aria-label="Search topics" value={f.q} onChange={(e) => set("q", e.target.value)} placeholder="Search topics — try “RBI”, “November 2026 appointments”, “high priority RBI Grade B”" />
          <select aria-label="Exam" className={`${inputCls} sm:w-44`} value={exam} onChange={(e) => setExam(e.target.value)}>
            {EXAMS.filter((e) => RATED_EXAMS.includes(e.id)).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Chip active={!f.priority} onClick={() => set("priority", "")}>All priorities</Chip>
          {Object.entries(PRIORITIES).map(([k, v]) => <Chip key={k} active={f.priority === k} onClick={() => set("priority", f.priority === k ? "" : k)}>{v.dot} {v.label}</Chip>)}
          <Chip active={f.highlighted} onClick={() => set("highlighted", !f.highlighted)}>🖍 Highlighted</Chip>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          <select aria-label="Category" className={`${inputCls} col-span-2`} value={f.category} onChange={(e) => set("category", e.target.value)}>
            <option value="">All categories</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}{counts[c] ? ` (${counts[c]})` : ""}</option>)}
          </select>
          <select aria-label="Source" className={inputCls} value={f.source} onChange={(e) => set("source", e.target.value)}><option value="">All sources</option>{SOURCES.map((x) => <option key={x}>{x}</option>)}</select>
          <select aria-label="Year" className={inputCls} value={f.year} onChange={(e) => set("year", e.target.value)}><option value="">All years</option>{years.map((y) => <option key={y}>{y}</option>)}</select>
          <select aria-label="Month" className={inputCls} value={f.month} onChange={(e) => set("month", e.target.value)}><option value="">All months</option>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
          <input type="date" aria-label="From date" className={inputCls} value={f.from} onChange={(e) => set("from", e.target.value)} />
          <input type="date" aria-label="To date" className={inputCls} value={f.to} onChange={(e) => set("to", e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Sort" className={`${inputCls} !w-44`} value={f.sort} onChange={(e) => set("sort", e.target.value)}><option value="priority">Priority first</option><option value="page">PDF order</option></select>
          <span className="text-xs text-slate-400">{data ? `${data.total} topic${data.total === 1 ? "" : "s"}` : ""}</span>
          {filtered && <button type="button" className={`${btn.ghost} ml-auto`} onClick={() => setF({ ...EMPTY, sort: f.sort })}>✕ Clear filters</button>}
        </div>
        {data?.understood?.partial && <p className="text-[12px] text-amber-700 dark:text-amber-300">No item has all of these words — showing items with any of them.</p>}
      </div>
      {loading && !data ? <SkeletonRows rows={4} /> : !data || data.items.length === 0 ? (
        <EmptyState icon="🧩" title={filtered ? "No topics match" : "No topics yet"}>{filtered ? "Try removing a filter." : "Upload a PDF. Each news item is extracted, categorised and rated for your exam — including from scanned and image-only PDFs."}</EmptyState>
      ) : (
        <>
          <div className={`grid gap-3 md:grid-cols-2 ${loading ? "opacity-60" : ""}`}>
            {data.items.map((r) => <RecordCard key={r.id} record={r} exam={data.understood?.exam || exam} token={token} onOpen={onOpen} onChange={change} />)}
          </div>
          {data.hasMore && <div className="text-center"><button type="button" className={btn.secondary} disabled={more} onClick={loadMore}>{more ? "Loading…" : `Load more (${data.total - data.items.length})`}</button></div>}
          <p className="text-[11px] text-slate-400 text-center">Priorities are based on syllabus relevance. They don't predict exam questions.</p>
        </>
      )}
    </div>
  );
}
