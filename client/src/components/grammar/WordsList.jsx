import { forwardRef, useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import api from "../../api/axios";
import Select from "../Select";
import Highlight from "./Highlight";
import WordDetailModal from "./WordDetailModal";
import { formatDate } from "./WordForm";
import { apiError, downloadBlob } from "../../utils/grammarParse";
import { hasSession, isNetworkError } from "../../utils/offlineStore";
import { getWordsCopy, queryWords } from "../../utils/grammarWordsOffline";

const SORT_OPTIONS = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "az", label: "A → Z" },
  { value: "za", label: "Z → A" },
];
const PAGE_SIZES = [10, 20, 50, 100].map((n) => ({ value: n, label: `${n} / page` }));

function useDebounced(value, ms) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const iconBtn = "w-8 h-8 rounded-lg flex items-center justify-center text-sm transition";

/**
 * All Words: server-side search, sort and pagination. `refreshKey` bumps
 * whenever words are added elsewhere on the page; `onChanged` lets the page
 * refresh stats after an edit/delete here.
 *
 * Without a session, or when the server can't be reached, the list is served
 * from the on-device copy (utils/grammarWordsOffline) with the same search,
 * sort and paging, read-only. `onSourceChange("copy" | "server")` tells the
 * page which one is showing.
 */
const WordsList = forwardRef(function WordsList({ refreshKey, onChanged, confirm, onSourceChange }, searchRef) {
  const [q, setQ] = useState("");
  const query = useDebounced(q.trim(), 250);
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [data, setData] = useState({ items: [], total: 0, pages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null); // { word, edit }
  const [exporting, setExporting] = useState(false);
  const [fromCopy, setFromCopy] = useState(null); // savedAt of the on-device copy when it is what's showing
  const [noCopy, setNoCopy] = useState(false); // signed out / offline and nothing saved on this device yet
  const reqId = useRef(0);
  const readOnly = fromCopy !== null;

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    setError("");
    setNoCopy(false);
    const params = { q: query, sort, page, limit };
    const show = (res, savedAt) => {
      if (page > res.pages && res.total > 0) {
        setPage(res.pages);
        return;
      }
      setData(res);
      setFromCopy(savedAt);
      onSourceChange?.(savedAt === null ? "server" : "copy");
    };
    const fromDevice = async () => {
      const copy = await getWordsCopy();
      if (id !== reqId.current) return;
      if (copy) show(queryWords(copy.items, params), copy.savedAt);
      else setNoCopy(true);
    };
    try {
      if (!hasSession()) {
        await fromDevice();
        return;
      }
      const { data: res } = await api.get("/grammar-words", { params });
      if (id !== reqId.current) return; // a newer request superseded this one
      show(res, null);
    } catch (err) {
      if (id !== reqId.current) return;
      if (isNetworkError(err)) await fromDevice();
      else setError(apiError(err, "Couldn't load your words"));
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [query, sort, page, limit, onSourceChange]);

  useEffect(() => { load(); }, [load, refreshKey]);
  useEffect(() => { setPage(1); }, [query, sort, limit]);

  const save = async (values) => {
    try {
      const { data: updated } = await api.patch(`/grammar-words/${selected.word.id}`, values);
      toast.success(`“${updated.word}” updated`);
      setSelected({ word: updated, edit: false });
      load();
      onChanged?.();
      return true;
    } catch (err) {
      toast.error(apiError(err, "Couldn't save changes"));
      return false;
    }
  };

  const remove = (w) => {
    confirm({
      title: `Delete “${w.word}”?`,
      message: "This permanently removes the word and its meaning from your vocabulary.",
      confirmLabel: "Delete",
      onConfirm: async () => {
        try {
          await api.delete(`/grammar-words/${w.id}`);
          toast.success(`“${w.word}” deleted`);
          setSelected((s) => (s?.word.id === w.id ? null : s));
          load();
          onChanged?.();
        } catch (err) {
          toast.error(apiError(err, "Couldn't delete"));
        }
      },
    });
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const res = await api.get("/grammar-words/export", { responseType: "blob" });
      // Named client-side: Content-Disposition isn't readable cross-origin
      // (the API lives on another host in production).
      const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      downloadBlob(res.data, `grammar-words-${today}.csv`);
      toast.success("Exported");
    } catch (err) {
      toast.error(apiError(err, "Export failed"));
    } finally {
      setExporting(false);
    }
  };

  const from = data.total ? (page - 1) * limit + 1 : 0;
  const to = Math.min(page * limit, data.total);

  return (
    <div className="glass-card p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
          📚 All Words{" "}
          <span className="text-sm font-semibold text-slate-400">
            ({query ? `${data.total} match${data.total === 1 ? "" : "es"}` : data.total})
          </span>
        </h2>
        {!readOnly && !noCopy && (
        <button
          onClick={exportCsv}
          disabled={exporting}
          className="px-3 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10 transition disabled:opacity-50"
        >
          {exporting ? "Exporting…" : "⬇️ Export CSV"}
        </button>
        )}
      </div>

      {readOnly && (
        <p className="text-[12px] rounded-xl px-3 py-2 bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200" role="status">
          📱 Showing the copy saved on this device ({new Date(fromCopy).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}). Read-only — {hasSession() ? "go online" : "sign in while online"} to add, edit or delete words.
        </p>
      )}

      {/* Search */}
      <div className="relative">
        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none">🔎</span>
        <input
          ref={searchRef}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search by word, meaning, synonym, antonym or example…  (press / to focus)"
          className="input-light !pl-11 !py-3.5 text-[15px]"
          aria-label="Search words"
        />
        {q && (
          <button onClick={() => setQ("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 px-2" aria-label="Clear search">
            ✕
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select value={sort} onChange={setSort} options={SORT_OPTIONS} className="w-40" ariaLabel="Sort" />
        <Select value={limit} onChange={setLimit} options={PAGE_SIZES} className="w-32" ariaLabel="Page size" />
        {loading && <span className="text-xs text-slate-400 animate-pulse">Loading…</span>}
      </div>

      {noCopy ? (
        <div className="text-center py-10 text-sm text-slate-500 dark:text-slate-400">
          <p className="text-3xl mb-2">📱</p>
          No copy of your words on this device yet.
          <br />
          {hasSession() ? "Open this page once while online and your words are saved here automatically." : "Sign in once while online and your words are saved here for offline reading."}
        </div>
      ) : error ? (
        <div className="text-center py-10">
          <p className="text-sm text-red-500">{error}</p>
          <button onClick={load} className="mt-3 text-xs text-indigo-500 hover:underline">Try again</button>
        </div>
      ) : !loading && data.items.length === 0 ? (
        <div className="text-center py-12 text-slate-400">
          <p className="text-4xl mb-2">{query ? "🔍" : "📖"}</p>
          <p className="text-sm">{query ? <>No words match “{query}”.</> : readOnly ? "No words in the copy on this device." : "No words yet — add your first one above."}</p>
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className={`hidden md:block rounded-xl border border-slate-200 dark:border-white/10 overflow-hidden transition-opacity ${loading ? "opacity-60" : ""}`}>
            <table className="w-full text-left text-sm table-fixed">
              <thead className="bg-slate-50 dark:bg-white/5 text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-semibold w-[16%]">Word</th>
                  <th className="px-4 py-2.5 font-semibold w-[32%]">Meaning</th>
                  <th className="px-4 py-2.5 font-semibold w-[12%]">Part of Speech</th>
                  <th className="px-4 py-2.5 font-semibold w-[22%]">Example</th>
                  <th className="px-4 py-2.5 font-semibold w-[10%]">Date Added</th>
                  <th className="px-4 py-2.5 font-semibold w-[8%] text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((w) => (
                  <tr
                    key={w.id}
                    onClick={() => setSelected({ word: w, edit: false })}
                    className="border-t border-slate-100 dark:border-white/5 hover:bg-indigo-50/50 dark:hover:bg-white/[0.03] cursor-pointer align-top"
                  >
                    <td className="px-4 py-3 font-semibold text-slate-800 dark:text-slate-100 break-words">
                      <Highlight text={w.word} query={query} />
                    </td>
                    <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                      <span className="line-clamp-3"><Highlight text={w.meaning} query={query} /></span>
                      {query && !matches(w.word, query) && !matches(w.meaning, query) && matchedExtra(w, query)}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400 capitalize">{w.partOfSpeech || "—"}</td>
                    <td className="px-4 py-3 text-xs italic text-slate-500 dark:text-slate-400">
                      <span className="line-clamp-2">{w.example ? <Highlight text={w.example} query={query} /> : "—"}</span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">{formatDate(w.dateAdded)}</td>
                    <td className="px-2 py-2" onClick={(e) => e.stopPropagation()}>
                      {!readOnly && <div className="flex justify-end gap-1">
                        <button onClick={() => setSelected({ word: w, edit: true })} className={`${iconBtn} text-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-500/10`} title="Edit" aria-label={`Edit ${w.word}`}>✏️</button>
                        <button onClick={() => remove(w)} className={`${iconBtn} text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10`} title="Delete" aria-label={`Delete ${w.word}`}>🗑</button>
                      </div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className={`md:hidden space-y-2 transition-opacity ${loading ? "opacity-60" : ""}`}>
            {data.items.map((w) => (
              <div
                key={w.id}
                onClick={() => setSelected({ word: w, edit: false })}
                className="rounded-xl border border-slate-200 dark:border-white/10 p-3 active:bg-slate-50 dark:active:bg-white/5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-800 dark:text-slate-100 break-words">
                      <Highlight text={w.word} query={query} />
                      {w.partOfSpeech && <span className="ml-2 text-[10px] font-medium text-indigo-500 capitalize">{w.partOfSpeech}</span>}
                    </p>
                    <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-3"><Highlight text={w.meaning} query={query} /></p>
                    {w.example && <p className="text-xs italic text-slate-400 mt-1 line-clamp-2"><Highlight text={w.example} query={query} /></p>}
                    {query && !matches(w.word, query) && !matches(w.meaning, query) && matchedExtra(w, query)}
                    <p className="text-[10px] text-slate-400 mt-1">{formatDate(w.dateAdded)}</p>
                  </div>
                  {!readOnly && <div className="flex flex-col gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <button onClick={() => setSelected({ word: w, edit: true })} className={`${iconBtn} text-indigo-500 bg-indigo-50 dark:bg-indigo-500/10`} aria-label={`Edit ${w.word}`}>✏️</button>
                    <button onClick={() => remove(w)} className={`${iconBtn} text-red-500 bg-red-50 dark:bg-red-500/10`} aria-label={`Delete ${w.word}`}>🗑</button>
                  </div>}
                </div>
              </div>
            ))}
          </div>

          {/* Pagination */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>Showing {from}–{to} of {data.total}</span>
            <Pager page={page} pages={data.pages} onPage={setPage} />
          </div>
        </>
      )}

      <WordDetailModal
        word={selected?.word}
        startInEdit={!readOnly && !!selected?.edit}
        readOnly={readOnly}
        query={query}
        onClose={() => setSelected(null)}
        onSave={save}
        onDelete={() => selected && remove(selected.word)}
      />
    </div>
  );
});

export default WordsList;

const matches = (text, query) => {
  const t = String(text || "").toLowerCase();
  return query.toLowerCase().split(/\s+/).some((term) => term && t.includes(term));
};

/** When the hit is only in synonyms/antonyms, say so — otherwise the row looks like a false match. */
function matchedExtra(w, query) {
  const syn = (w.synonyms || []).filter((s) => matches(s, query));
  const ant = (w.antonyms || []).filter((s) => matches(s, query));
  if (!syn.length && !ant.length) return null;
  return (
    <p className="text-[11px] text-slate-400 mt-1">
      {syn.length > 0 && <>Synonym: <Highlight text={syn.join(", ")} query={query} /> </>}
      {ant.length > 0 && <>Antonym: <Highlight text={ant.join(", ")} query={query} /></>}
    </p>
  );
}

function Pager({ page, pages, onPage }) {
  if (pages <= 1) return null;
  const nums = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages));
  const list = [...nums].sort((a, b) => a - b);
  const btn = "min-w-[32px] h-8 px-2 rounded-lg font-semibold transition";
  return (
    <div className="flex items-center gap-1">
      <button disabled={page <= 1} onClick={() => onPage(page - 1)} className={`${btn} bg-slate-100 dark:bg-white/5 disabled:opacity-40`} aria-label="Previous page">‹</button>
      {list.map((n, i) => (
        <span key={n} className="flex items-center gap-1">
          {i > 0 && n - list[i - 1] > 1 && <span className="px-1 text-slate-400">…</span>}
          <button
            onClick={() => onPage(n)}
            className={`${btn} ${n === page ? "bg-indigo-500 text-white" : "bg-slate-100 dark:bg-white/5 hover:bg-slate-200 dark:hover:bg-white/10"}`}
            aria-current={n === page ? "page" : undefined}
          >
            {n}
          </button>
        </span>
      ))}
      <button disabled={page >= pages} onClick={() => onPage(page + 1)} className={`${btn} bg-slate-100 dark:bg-white/5 disabled:opacity-40`} aria-label="Next page">›</button>
    </div>
  );
}
