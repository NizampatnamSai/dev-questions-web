import { memo, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import api from "../../api/axios";
import { PARTS_OF_SPEECH, validateItem, wordKey, toPayload, blankItem, apiError } from "../../utils/grammarParse";

const PAGE_SIZE = 25;
const CHUNK = 100;        // rows per /bulk request — keeps each request quick and progress smooth
const DUP_CHUNK = 2000;   // keys per /check-duplicates request

const STATUS_STYLE = {
  valid: "bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  duplicate: "bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-400",
  invalid: "bg-red-100 dark:bg-red-500/15 text-red-600 dark:text-red-400",
};

const cellCls =
  "w-full min-w-0 bg-transparent px-2 py-1.5 rounded-lg text-xs outline-none border border-transparent hover:border-slate-200 dark:hover:border-white/10 focus:border-indigo-400 focus:bg-white dark:focus:bg-slate-900 text-slate-700 dark:text-slate-200";

// Grow text cells with their content (capped) so long meanings aren't clipped.
const autoRows = (text, perLine) => Math.min(4, Math.max(1, Math.ceil(String(text || "").length / perLine)));

const PreviewRow = memo(function PreviewRow({ row, info, onChange, onRemove, disabled }) {
  const ch = (k) => (e) => onChange(row._id, k, e.target.value);
  return (
    <tr className={`border-t border-slate-100 dark:border-white/5 align-top ${info.status === "invalid" ? "bg-red-50/40 dark:bg-red-500/[0.04]" : ""}`}>
      <td className="px-2 py-2 text-[11px] text-slate-400 tabular-nums">{info.n}</td>
      <td className="px-2 py-2 min-w-[130px] max-w-[170px]">
        <span className={`inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full ${STATUS_STYLE[info.status]}`}>
          {info.status === "valid" ? "Valid" : info.status === "duplicate" ? "Already saved" : "Invalid"}
        </span>
        {info.messages.length > 0 && (
          <p className={`text-[10px] mt-1 leading-snug ${info.status === "invalid" ? "text-red-500" : "text-amber-600 dark:text-amber-400"}`}>
            {info.messages.join(" · ")}
          </p>
        )}
      </td>
      <td className="px-1 py-1 min-w-[130px]"><input disabled={disabled} className={cellCls + " font-semibold"} value={row.word} onChange={ch("word")} placeholder="Word" /></td>
      <td className="px-1 py-1 min-w-[220px]"><textarea disabled={disabled} rows={autoRows(row.meaning, 34)} className={cellCls + " resize-y"} value={row.meaning} onChange={ch("meaning")} placeholder="Meaning" /></td>
      <td className="px-1 py-1 min-w-[120px]">
        <select disabled={disabled} className={cellCls + " cursor-pointer"} value={PARTS_OF_SPEECH.includes(row.partOfSpeech) || !row.partOfSpeech ? row.partOfSpeech : "__bad"} onChange={ch("partOfSpeech")}>
          <option value="">—</option>
          {!PARTS_OF_SPEECH.includes(row.partOfSpeech) && row.partOfSpeech && <option value="__bad" disabled>{row.partOfSpeech} (?)</option>}
          {PARTS_OF_SPEECH.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </td>
      <td className="px-1 py-1 min-w-[180px]"><textarea disabled={disabled} rows={autoRows(row.example, 28)} className={cellCls + " resize-y"} value={row.example} onChange={ch("example")} placeholder="Example" /></td>
      <td className="px-1 py-1 min-w-[130px]"><input disabled={disabled} className={cellCls} value={row.synonyms} onChange={ch("synonyms")} placeholder="Synonyms" /></td>
      <td className="px-1 py-1 min-w-[130px]"><input disabled={disabled} className={cellCls} value={row.antonyms} onChange={ch("antonyms")} placeholder="Antonyms" /></td>
      <td className="px-1 py-1 min-w-[140px]"><input disabled={disabled} className={cellCls} value={row.notes} onChange={ch("notes")} placeholder="Notes" /></td>
      <td className="px-1 py-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => onRemove(row._id)}
          className="w-7 h-7 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 transition disabled:opacity-40"
          title="Remove row"
          aria-label="Remove row"
        >
          ✕
        </button>
      </td>
    </tr>
  );
});

/**
 * Editable preview + importer shared by CSV Import and Bulk Paste.
 * `items` are preview rows (see blankItem); the parent owns them so it can
 * replace them on a new parse.
 */
export default function ImportPreview({ items, setItems, onImported, onClear }) {
  const [dupMode, setDupMode] = useState("skip");
  const [existing, setExisting] = useState({}); // wordKey -> {id, word, meaning} | null (checked, not found)
  const [checking, setChecking] = useState(false);
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [summary, setSummary] = useState(null);
  const [recheck, setRecheck] = useState(0);
  const cancelRef = useRef(false);
  const summaryRef = useRef(null);

  // ── Per-row status ────────────────────────────────────────────────────────
  const infos = useMemo(() => {
    const seen = new Map();
    const map = new Map();
    items.forEach((it, i) => {
      const messages = validateItem(it);
      if (it.serverError) messages.push(it.serverError);
      const key = wordKey(it.word);
      let status = messages.length ? "invalid" : "valid";
      if (key) {
        if (seen.has(key)) {
          status = "invalid";
          messages.push(`Repeated in this list (row ${seen.get(key)})`);
        } else seen.set(key, i + 1);
      }
      if (status === "valid" && key && existing[key]) {
        status = "duplicate";
        messages.push(dupMode === "update" ? "Will update saved word" : "Will be skipped");
      }
      map.set(it._id, { n: i + 1, status, messages, key });
    });
    return map;
  }, [items, existing, dupMode]);

  const counts = useMemo(() => {
    const c = { all: items.length, valid: 0, invalid: 0, duplicate: 0 };
    infos.forEach((i) => { c[i.status]++; });
    return c;
  }, [infos, items.length]);

  // ── Duplicate check against the database (only keys not yet checked) ─────
  const keysSig = useMemo(() => [...new Set(items.map((i) => wordKey(i.word)).filter(Boolean))].sort().join("\n"), [items]);
  useEffect(() => {
    const keys = keysSig ? keysSig.split("\n").filter((k) => !(k in existing)) : [];
    if (!keys.length) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      setChecking(true);
      try {
        const found = {};
        for (let i = 0; i < keys.length; i += DUP_CHUNK) {
          const slice = keys.slice(i, i + DUP_CHUNK);
          const { data } = await api.post("/grammar-words/check-duplicates", { words: slice });
          slice.forEach((k) => { found[k] = data.existing[k] ?? null; });
          if (cancelled) return;
        }
        setExisting((s) => ({ ...s, ...found }));
      } catch (err) {
        if (!cancelled) toast.error("Couldn't check for duplicates: " + apiError(err));
      } finally {
        if (!cancelled) setChecking(false);
      }
    }, 400);
    return () => { cancelled = true; clearTimeout(t); };
  }, [keysSig, recheck]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Filtering + paging ────────────────────────────────────────────────────
  const visible = useMemo(
    () => (filter === "all" ? items : items.filter((it) => infos.get(it._id)?.status === filter)),
    [items, infos, filter],
  );
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const curPage = Math.min(page, pages);
  const pageRows = visible.slice((curPage - 1) * PAGE_SIZE, curPage * PAGE_SIZE);

  const onChange = (id, k, v) => {
    setItems((rows) => rows.map((r) => (r._id === id ? { ...r, [k]: v, serverError: undefined } : r)));
  };
  const onRemove = (id) => setItems((rows) => rows.filter((r) => r._id !== id));
  const addRow = () => {
    setItems((rows) => [...rows, blankItem()]);
    setFilter("all");
    setPage(Math.ceil((items.length + 1) / PAGE_SIZE));
  };
  const removeInvalid = () => setItems((rows) => rows.filter((r) => infos.get(r._id)?.status !== "invalid"));

  // ── Import ────────────────────────────────────────────────────────────────
  const toSend = items.filter((it) => {
    const s = infos.get(it._id)?.status;
    return s === "valid" || (s === "duplicate" && dupMode === "update");
  });
  const skippedDupIds = dupMode === "skip" ? items.filter((it) => infos.get(it._id)?.status === "duplicate").map((i) => i._id) : [];

  const runImport = async () => {
    if (!toSend.length) {
      toast.error(counts.duplicate ? "Everything here is already saved — switch to “Update existing” to overwrite." : "No valid rows to import.");
      return;
    }
    cancelRef.current = false;
    setImporting(true);
    setSummary(null);
    setProgress({ done: 0, total: toSend.length });

    const outcome = { inserted: 0, updated: 0, skipped: skippedDupIds.length, failed: 0, cancelled: 0 };
    const doneIds = new Set(skippedDupIds);
    const failedErrors = new Map();
    const failures = [];

    for (let i = 0; i < toSend.length; i += CHUNK) {
      if (cancelRef.current) {
        outcome.cancelled = toSend.length - i;
        break;
      }
      const chunk = toSend.slice(i, i + CHUNK);
      try {
        const { data } = await api.post("/grammar-words/bulk", { items: chunk.map(toPayload), onDuplicate: dupMode });
        data.results.forEach((r) => {
          const row = chunk[r.index];
          if (!row) return;
          if (r.status === "failed") {
            outcome.failed++;
            failedErrors.set(row._id, r.error || "Failed");
            failures.push({ word: row.word || `(row ${infos.get(row._id)?.n})`, error: r.error });
          } else {
            outcome[r.status]++;
            doneIds.add(row._id);
          }
        });
      } catch (err) {
        const msg = apiError(err, "Request failed");
        chunk.forEach((row) => {
          outcome.failed++;
          failedErrors.set(row._id, msg);
        });
        failures.push({ word: `${chunk.length} rows`, error: msg });
      }
      setProgress({ done: Math.min(toSend.length, i + CHUNK), total: toSend.length });
    }

    // Keep only rows that still need attention, with the server's reason.
    setItems((rows) =>
      rows
        .filter((r) => !doneIds.has(r._id))
        .map((r) => (failedErrors.has(r._id) ? { ...r, serverError: failedErrors.get(r._id) } : r)),
    );
    // Newly saved words now exist — let the duplicate cache learn that.
    setExisting({});
    setRecheck((n) => n + 1);
    setImporting(false);
    setPage(1);
    setFilter("all");
    setSummary({ ...outcome, invalidLeft: counts.invalid, failures: failures.slice(0, 50) });

    const saved = outcome.inserted + outcome.updated;
    if (saved) toast.success(`Saved ${saved} word${saved === 1 ? "" : "s"}`);
    else if (outcome.failed) toast.error("Nothing was saved — see the errors below");
    onImported?.(outcome);
  };

  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;

  // The result shows at the top of the preview; Save All may have been pressed
  // at the bottom of a long table, so bring it into view.
  useEffect(() => {
    if (summary) summaryRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [summary]);

  if (!items.length && !summary) return null;

  return (
    <div className="space-y-3">
      {summary && <div ref={summaryRef} className="scroll-mt-24"><ImportSummary summary={summary} onClose={() => setSummary(null)} /></div>}

      {items.length > 0 && (
        <>
          {/* Nothing is saved until Save All — make that obvious, with the button up here too. */}
          {!importing && toSend.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl px-3 py-2.5 bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:border-amber-500/20" role="status">
              <span className="text-sm flex-1 min-w-[200px]">
                ⚠️ <b>Not saved yet.</b> Review the {toSend.length} word{toSend.length === 1 ? "" : "s"} below, then save them to your vocabulary.
              </span>
              <button type="button" className="btn-primary text-sm" onClick={runImport}>
                💾 Save All ({toSend.length})
              </button>
            </div>
          )}
          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            {[
              ["all", "All"],
              ["valid", "Valid"],
              ["duplicate", "Already saved"],
              ["invalid", "Invalid"],
            ].map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => { setFilter(k); setPage(1); }}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold transition ${
                  filter === k
                    ? "bg-indigo-500 text-white shadow"
                    : "bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10"
                }`}
              >
                {label} <span className="opacity-75">({counts[k]})</span>
              </button>
            ))}
            {checking && <span className="text-[11px] text-slate-400 animate-pulse">Checking duplicates…</span>}
            <div className="flex-1" />
            {counts.invalid > 0 && (
              <button type="button" disabled={importing} onClick={removeInvalid} className="text-xs text-red-500 hover:underline disabled:opacity-40">
                Remove invalid rows
              </button>
            )}
            <button type="button" disabled={importing} onClick={addRow} className="text-xs text-indigo-500 hover:underline disabled:opacity-40">
              + Add row
            </button>
          </div>

          {/* Table */}
          <div className="rounded-xl border border-slate-200 dark:border-white/10 overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-slate-50 dark:bg-white/5 text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-2 py-2 font-semibold">#</th>
                  <th className="px-2 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Word *</th>
                  <th className="px-3 py-2 font-semibold">Meaning *</th>
                  <th className="px-3 py-2 font-semibold">Part of Speech</th>
                  <th className="px-3 py-2 font-semibold">Example</th>
                  <th className="px-3 py-2 font-semibold">Synonyms</th>
                  <th className="px-3 py-2 font-semibold">Antonyms</th>
                  <th className="px-3 py-2 font-semibold">Notes</th>
                  <th className="px-1 py-2" />
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row) => (
                  <PreviewRow key={row._id} row={row} info={infos.get(row._id)} onChange={onChange} onRemove={onRemove} disabled={importing} />
                ))}
                {!pageRows.length && (
                  <tr>
                    <td colSpan={10} className="text-center text-xs text-slate-400 py-8">No rows in this filter.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {pages > 1 && (
            <div className="flex items-center justify-center gap-2 text-xs">
              <button type="button" disabled={curPage <= 1} onClick={() => setPage(curPage - 1)} className="px-3 py-1 rounded-lg bg-slate-100 dark:bg-white/5 disabled:opacity-40">‹ Prev</button>
              <span className="text-slate-500">Page {curPage} of {pages}</span>
              <button type="button" disabled={curPage >= pages} onClick={() => setPage(curPage + 1)} className="px-3 py-1 rounded-lg bg-slate-100 dark:bg-white/5 disabled:opacity-40">Next ›</button>
            </div>
          )}

          {/* Import bar */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-xl bg-slate-50 dark:bg-white/[0.03] border border-slate-200 dark:border-white/10">
            <div className="text-xs text-slate-600 dark:text-slate-300 space-y-1 flex-1">
              <p>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">{counts.valid} valid</span>
                {" · "}
                <span className="font-semibold text-amber-600 dark:text-amber-400">{counts.duplicate} already saved</span>
                {" · "}
                <span className="font-semibold text-red-500">{counts.invalid} invalid</span>
                {counts.invalid > 0 && <span className="text-slate-400"> (fix or remove — invalid rows are not imported)</span>}
              </p>
              {counts.duplicate > 0 && (
                <div className="flex items-center gap-3 flex-wrap">
                  <span className="text-slate-500">Words already saved:</span>
                  {[
                    ["skip", "Skip them"],
                    ["update", "Update existing"],
                  ].map(([v, l]) => (
                    <label key={v} className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input type="radio" name="dupMode" value={v} checked={dupMode === v} disabled={importing} onChange={() => setDupMode(v)} className="accent-indigo-500" />
                      {l}
                    </label>
                  ))}
                </div>
              )}
            </div>
            <div className="flex gap-2 shrink-0">
              {importing ? (
                <button type="button" onClick={() => { cancelRef.current = true; }} className="px-4 py-2 text-sm rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300">
                  Stop
                </button>
              ) : (
                <button type="button" onClick={onClear} className="px-4 py-2 text-sm rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5">
                  Clear
                </button>
              )}
              <button type="button" className="btn-primary" disabled={importing || !toSend.length} onClick={runImport}>
                {importing ? `Importing… ${pct}%` : `Save All (${toSend.length})`}
              </button>
            </div>
          </div>

          {importing && (
            <div>
              <div className="h-2 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
                <div className="h-full bg-gradient-to-r from-indigo-500 to-purple-500 transition-all duration-300" style={{ width: `${pct}%` }} />
              </div>
              <p className="text-[11px] text-slate-400 mt-1">{progress.done} / {progress.total} processed</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ImportSummary({ summary, onClose }) {
  const tone = summary.failed ? "border-amber-300 dark:border-amber-500/30" : "border-emerald-300 dark:border-emerald-500/30";
  return (
    <div className={`rounded-xl border ${tone} bg-white/60 dark:bg-white/[0.03] p-4 text-sm`}>
      <div className="flex items-start justify-between gap-3">
        <p className="font-semibold text-slate-800 dark:text-slate-100">
          {summary.failed ? "⚠️ Import finished with some problems" : "✅ Import complete"}
        </p>
        <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Dismiss">✕</button>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 mt-2 text-xs">
        <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{summary.inserted} added</span>
        <span className="text-indigo-600 dark:text-indigo-400 font-semibold">{summary.updated} updated</span>
        <span className="text-amber-600 dark:text-amber-400 font-semibold">{summary.skipped} skipped (duplicates)</span>
        <span className="text-red-500 font-semibold">{summary.failed} failed</span>
        {summary.cancelled > 0 && <span className="text-slate-500 font-semibold">{summary.cancelled} not sent (stopped)</span>}
        {summary.invalidLeft > 0 && <span className="text-slate-500 font-semibold">{summary.invalidLeft} invalid row{summary.invalidLeft === 1 ? "" : "s"} not imported</span>}
      </div>
      {summary.failures.length > 0 && (
        <ul className="mt-2 text-xs text-red-500 space-y-0.5 max-h-32 overflow-y-auto">
          {summary.failures.map((f, i) => (
            <li key={i}><span className="font-semibold">{f.word}</span>: {f.error}</li>
          ))}
        </ul>
      )}
      {(summary.failed > 0 || summary.cancelled > 0 || summary.invalidLeft > 0) && (
        <p className="text-[11px] text-slate-400 mt-2">Rows that weren't saved are still in the table below — fix them and click Save All again.</p>
      )}
    </div>
  );
}
