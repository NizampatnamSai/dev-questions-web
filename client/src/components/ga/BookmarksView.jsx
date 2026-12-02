import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { ga } from "./gaApi";
import { apiError } from "./gaModel";
import { EmptyState, SkeletonRows, TypeBadge, btn, inputCls, useDebounced } from "./ui";

const PAGE = 40;

export default function BookmarksView({ refreshKey, onOpen, onChanged }) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null); // { id, title, note }
  const dq = useDebounced(q, 350);

  const load = useCallback(async (append = false) => {
    if (!append) setLoading(true);
    try {
      const d = await ga.bookmarks({ q: dq.trim() || undefined, skip: append ? items.length : 0, limit: PAGE });
      setItems((xs) => (append ? [...xs, ...d.items] : d.items));
      setTotal(d.total);
      setHasMore(d.hasMore);
    } catch (err) {
      toast.error(apiError(err, "Couldn't load bookmarks."));
    } finally {
      setLoading(false);
    }
  }, [dq, items.length]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [dq, refreshKey]);

  const save = async () => {
    try {
      const saved = await ga.editBookmark(editing.id, { title: editing.title, note: editing.note });
      setItems((xs) => xs.map((x) => (x.id === saved.id ? { ...x, ...saved } : x)));
      setEditing(null);
    } catch (err) { toast.error(apiError(err)); }
  };
  const remove = async (b) => {
    try {
      await ga.removeBookmark(b.id);
      setItems((xs) => xs.filter((x) => x.id !== b.id));
      setTotal((t) => t - 1);
      onChanged?.();
      toast("Bookmark removed", { icon: "🔖" });
    } catch (err) { toast.error(apiError(err)); }
  };

  return (
    <div className="space-y-4">
      <label className="relative block">
        <span className="sr-only">Search bookmarks</span>
        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true">🔍</span>
        <input className={`${inputCls} pl-9`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search bookmark titles, notes or PDF…" />
      </label>

      {loading ? <SkeletonRows rows={4} /> : items.length === 0 ? (
        q ? <EmptyState icon="🔎" title="No bookmarks match" /> : (
          <EmptyState icon="🔖" title="No bookmarks yet">While reading a PDF, tap the bookmark button to save the page. Add a note to remember why.</EmptyState>
        )
      ) : (
        <>
          <p className="text-xs text-slate-400 px-1">{total} bookmark{total === 1 ? "" : "s"}</p>
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 divide-y divide-slate-100 dark:divide-slate-800">
            {items.map((b) => (
              <div key={b.id} className="p-3 sm:p-4">
                {editing?.id === b.id ? (
                  <div className="space-y-2">
                    <input className={inputCls} value={editing.title} maxLength={200} onChange={(e) => setEditing((s) => ({ ...s, title: e.target.value }))} aria-label="Bookmark title" />
                    <textarea className={inputCls} rows={2} value={editing.note} maxLength={3000} onChange={(e) => setEditing((s) => ({ ...s, note: e.target.value }))} placeholder="Note" aria-label="Bookmark note" />
                    <div className="flex justify-end gap-2">
                      <button type="button" className={btn.secondary} onClick={() => setEditing(null)}>Cancel</button>
                      <button type="button" className={btn.primary} onClick={save}>Save</button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-3">
                    <span className="text-xl mt-0.5" aria-hidden="true">🔖</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-[14px] font-semibold text-slate-800 dark:text-slate-100">{b.title} <span className="text-[11px] font-bold text-slate-400">· page {b.page}</span></p>
                      {b.note && <p className="text-[12.5px] text-slate-600 dark:text-slate-300 mt-0.5 whitespace-pre-line">{b.note}</p>}
                      <p className="text-[11px] text-slate-400 mt-1 flex items-center gap-1.5 flex-wrap">
                        {b.type && <TypeBadge type={b.type} />} <span className="truncate">{b.pdfTitle}</span>{b.periodLabel ? ` · ${b.periodLabel}` : ""}
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-1">
                      <button type="button" className={btn.ghost} onClick={() => onOpen({ id: b.pdfId }, b.page)}>📖 Open</button>
                      <button type="button" className={btn.ghost} onClick={() => setEditing({ id: b.id, title: b.title, note: b.note || "" })}>Edit</button>
                      <button type="button" className={`${btn.ghost} text-red-600 dark:text-red-400`} onClick={() => remove(b)}>Remove</button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
          {hasMore && <div className="text-center"><button type="button" className={btn.secondary} onClick={() => load(true)}>Load more</button></div>}
        </>
      )}
    </div>
  );
}
