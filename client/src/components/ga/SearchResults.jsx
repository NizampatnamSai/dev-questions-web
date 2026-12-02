import { useEffect, useState } from "react";
import { ga, mediaToken } from "./gaApi";
import RecordCard from "./RecordCard";
import { COLORS, apiError, periodText, sourceLabel } from "./gaModel";
import { EmptyState, SkeletonRows, TypeBadge, btn } from "./ui";

function Mark({ text, q }) {
  const words = q.split(/\s+/).filter((w) => w.length > 2).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length || !text) return text || null;
  const parts = text.split(new RegExp(`(${words.join("|")})`, "ig"));
  return parts.map((p, i) => (i % 2 ? <mark key={i} className="bg-amber-200/70 dark:bg-amber-700/50 text-inherit rounded px-0.5">{p}</mark> : p));
}

export default function SearchResults({ q, onOpen, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [more, setMore] = useState(false);
  const [token, setToken] = useState(null);
  useEffect(() => { mediaToken().then(setToken).catch(() => {}); }, []);

  useEffect(() => {
    let cancelled = false;
    setData(null); setError("");
    ga.search(q).then((d) => { if (!cancelled) setData(d); }).catch((err) => { if (!cancelled) setError(apiError(err, "Search failed.")); });
    return () => { cancelled = true; };
  }, [q]);

  const loadMore = async () => {
    setMore(true);
    try {
      const d = await ga.search(q, data.pages.length);
      setData((x) => ({ ...x, pages: [...x.pages, ...d.pages], hasMorePages: d.hasMorePages }));
    } finally { setMore(false); }
  };

  const total = data ? data.pdfs.length + data.records.length + data.pages.length + data.highlights.length + data.bookmarks.length : 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200">Results for “{q}”</h3>
        <button type="button" className={`${btn.ghost} ml-auto`} onClick={onClose}>✕ Close search</button>
      </div>
      {error ? <p className="text-sm text-red-600">{error}</p> : !data ? <SkeletonRows rows={4} /> : total === 0 ? (
        <EmptyState icon="🔎" title="Nothing found">No PDF titles, page text, highlights or notes match. If a PDF is still being processed, try again when it shows “Searchable”.</EmptyState>
      ) : (
        <div className="space-y-5">
          {data.pdfs.length > 0 && (
            <section>
              <h4 className="text-[11px] font-bold uppercase tracking-wide text-slate-400 mb-2">PDFs ({data.pdfs.length})</h4>
              <div className="grid sm:grid-cols-2 gap-2">
                {data.pdfs.map((p) => (
                  <button key={p.id} type="button" onClick={() => onOpen(p)} className="text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-3 hover:border-amber-300">
                    <div className="flex items-center gap-1.5"><TypeBadge type={p.type} /><span className="text-[11px] font-bold text-slate-500">{sourceLabel(p)}</span></div>
                    <p className="text-[13.5px] font-semibold text-slate-800 dark:text-slate-100 mt-1"><Mark text={p.title} q={q} /></p>
                    <p className="text-[11px] text-slate-400">{periodText(p)}</p>
                  </button>
                ))}
              </div>
            </section>
          )}
          {data.records.length > 0 && (
            <section>
              <h4 className="text-[11px] font-bold uppercase tracking-wide text-slate-400 mb-2">Topics ({data.recordTotal}){data.recordTotal > data.records.length ? ` — first ${data.records.length}; use the Topics tab for the rest` : ""}</h4>
              {data.understood?.partial && <p className="text-[12px] text-amber-700 dark:text-amber-300 mb-2">No topic has all of these words — showing topics with any of them.</p>}
              <div className="grid gap-3 md:grid-cols-2">
                {data.records.map((r) => <RecordCard key={r.id} record={r} exam={data.understood?.exam || "ibps-po"} token={token} onOpen={onOpen} onChange={(n) => setData((d) => ({ ...d, records: d.records.map((x) => (x.id === n.id ? n : x)) }))} />)}
              </div>
            </section>
          )}
          {data.pages.length > 0 && (
            <section>
              <h4 className="text-[11px] font-bold uppercase tracking-wide text-slate-400 mb-2">Inside PDFs</h4>
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 divide-y divide-slate-100 dark:divide-slate-800">
                {data.pages.map((r, i) => (
                  <button key={`${r.pdfId}-${r.page}-${i}`} type="button" onClick={() => onOpen({ id: r.pdfId }, r.page)} className="w-full text-left p-3 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    {r.heading && <p className="text-[13px] font-semibold text-slate-800 dark:text-slate-100"><Mark text={r.heading} q={q} /></p>}
                    <p className="text-[12.5px] text-slate-600 dark:text-slate-300 leading-relaxed"><Mark text={r.snippet} q={q} /></p>
                    <p className="text-[11px] text-slate-400 mt-1">📄 {r.source} · {r.periodLabel} · page {r.page}</p>
                  </button>
                ))}
              </div>
              {data.hasMorePages && <div className="text-center mt-2"><button type="button" className={btn.secondary} disabled={more} onClick={loadMore}>{more ? "Loading…" : "More results"}</button></div>}
            </section>
          )}
          {data.highlights.length > 0 && (
            <section>
              <h4 className="text-[11px] font-bold uppercase tracking-wide text-slate-400 mb-2">Highlights & notes</h4>
              <div className="space-y-2">
                {data.highlights.map((h) => (
                  <button key={h.id} type="button" onClick={() => onOpen({ id: h.pdfId }, h.page)} className={`w-full text-left rounded-xl border-l-4 ${COLORS[h.color]?.bar} bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-3`}>
                    <p className="text-[13px] text-slate-700 dark:text-slate-200 line-clamp-3"><Mark text={h.text} q={q} /></p>
                    {h.note && <p className="text-[12px] text-slate-500 italic mt-0.5">📝 <Mark text={h.note} q={q} /></p>}
                    <p className="text-[11px] text-slate-400 mt-1">{h.pdfTitle} · page {h.page}</p>
                  </button>
                ))}
              </div>
            </section>
          )}
          {data.bookmarks.length > 0 && (
            <section>
              <h4 className="text-[11px] font-bold uppercase tracking-wide text-slate-400 mb-2">Bookmarks</h4>
              <div className="space-y-2">
                {data.bookmarks.map((b) => (
                  <button key={b.id} type="button" onClick={() => onOpen({ id: b.pdfId }, b.page)} className="w-full text-left rounded-xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-3">
                    <p className="text-[13px] font-semibold text-slate-800 dark:text-slate-100">🔖 <Mark text={b.title} q={q} /> <span className="text-[11px] text-slate-400">· page {b.page}</span></p>
                    {b.note && <p className="text-[12px] text-slate-500"><Mark text={b.note} q={q} /></p>}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
