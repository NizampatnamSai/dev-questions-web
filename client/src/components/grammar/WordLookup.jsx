import { useRef, useState } from "react";
import toast from "react-hot-toast";
import api from "../../api/axios";
import WordForm from "./WordForm";
import { apiError } from "../../utils/grammarParse";

// Look Up: type a word, get its meanings (AI exam-style senses + dictionary
// senses from GET /grammar-words/lookup), tap the one(s) you want, check the
// pre-filled form and save it to your vocabulary.

const DICT_URL = "https://api.dictionaryapi.dev/api/v2/entries/en/";

/** Used only when the server has no /lookup route yet (older deploy). */
async function dictionaryOnly(word) {
  const res = await fetch(DICT_URL + encodeURIComponent(word));
  if (!res.ok) return { word, baseForm: "", options: [] };
  const data = await res.json();
  const options = [];
  for (const entry of Array.isArray(data) ? data : []) {
    for (const m of entry.meanings || []) {
      for (const d of (m.definitions || []).slice(0, 3)) {
        if (!d.definition) continue;
        options.push({
          source: "dictionary",
          partOfSpeech: m.partOfSpeech || "",
          meaning: d.definition,
          example: d.example || "",
          synonyms: [...new Set([...(d.synonyms || []), ...(m.synonyms || [])])].slice(0, 6),
          antonyms: [...new Set([...(d.antonyms || []), ...(m.antonyms || [])])].slice(0, 6),
        });
      }
    }
  }
  return { word, baseForm: "", options: options.slice(0, 7), limited: true };
}

const union = (lists) => [...new Map(lists.flat().map((x) => [x.toLowerCase(), x])).values()].slice(0, 10);

/** One word entry from the chosen meanings. */
function combine(word, chosen) {
  const first = chosen[0];
  return {
    word,
    partOfSpeech: first.partOfSpeech || "",
    meaning: chosen.length === 1 ? first.meaning : chosen.map((o, i) => `${i + 1}. ${o.meaning}`).join("\n"),
    example: chosen.map((o) => o.example).filter(Boolean).slice(0, 2).join("\n"),
    synonyms: union(chosen.map((o) => o.synonyms || [])),
    antonyms: union(chosen.map((o) => o.antonyms || [])),
    notes: [...new Set(chosen.map((o) => o.hindi).filter(Boolean))].map((h) => `Hindi: ${h}`).join("\n"),
  };
}

const POS_TONE = {
  noun: "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  verb: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  adjective: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  adverb: "bg-pink-100 text-pink-700 dark:bg-pink-500/15 dark:text-pink-300",
};

export default function WordLookup({ onSave }) {
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null); // { word, baseForm, options, alreadySaved }
  const [saveAs, setSaveAs] = useState("");
  const [picked, setPicked] = useState([]); // indexes, in the order tapped
  const [formKey, setFormKey] = useState(0);
  const inputRef = useRef(null);

  const search = async (word = q) => {
    const w = word.trim();
    if (!w) { inputRef.current?.focus(); return; }
    setLoading(true);
    setResult(null);
    setPicked([]);
    try {
      let data;
      try {
        ({ data } = await api.get("/grammar-words/lookup", { params: { word: w } }));
      } catch (err) {
        if (err?.response?.status !== 404) throw err;
        data = await dictionaryOnly(w); // server not updated yet
      }
      setResult(data);
      setSaveAs(data.word || w);
      if (!data.options?.length && !data.summary) toast.error(`No meanings found for “${w}”${data.baseForm ? ` — did you mean “${data.baseForm}”?` : ""}`);
    } catch (err) {
      toast.error(apiError(err, "Couldn't look that up — check your connection"));
    } finally {
      setLoading(false);
    }
  };

  const toggle = (i) => {
    setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]));
    setFormKey((k) => k + 1);
  };

  // The summary (Google-style main meaning) is card 0 when the server sends one.
  const cards = result ? [...(result.summary ? [result.summary] : []), ...(result.options || [])] : [];
  const chosen = picked.map((i) => cards[i]).filter(Boolean);
  const draft = chosen.length ? combine(saveAs, chosen) : null;

  const save = async (values) => {
    const ok = await onSave(values);
    if (ok) {
      setResult(null);
      setPicked([]);
      setQ("");
      inputRef.current?.focus();
    }
    return ok;
  };

  return (
    <div className="space-y-4">
      <form
        className="flex gap-2"
        onSubmit={(e) => { e.preventDefault(); search(); }}
      >
        <div className="relative flex-1">
          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" aria-hidden="true">🔎</span>
          <input
            ref={inputRef}
            className="input-light !pl-10 !py-3 text-[15px]"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Type a word to find its meaning — e.g. eroding"
            aria-label="Word to look up"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={60}
          />
        </div>
        <button type="submit" className="btn-primary shrink-0" disabled={loading}>
          {loading ? <><span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" /> Searching…</> : "Find meaning"}
        </button>
      </form>

      {loading && (
        <div className="grid sm:grid-cols-2 gap-2">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-24 rounded-xl bg-slate-100 dark:bg-white/5 animate-pulse" />)}
        </div>
      )}

      {result && !loading && (
        <div className="space-y-3">
          {result.alreadySaved && (
            <p className="text-[13px] rounded-xl px-3 py-2 bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200" role="status">
              ⚠️ “{result.alreadySaved.word}” is already in your vocabulary — saving again will be refused. Search it in All Words below to edit it.
            </p>
          )}

          {result.limited && (
            <p className="text-[12px] rounded-xl px-3 py-2 bg-slate-100 text-slate-600 dark:bg-white/5 dark:text-slate-300" role="status">
              📕 Dictionary meanings only — the server you're connected to hasn't been updated yet. Once the latest backend is deployed you'll also get a simple main meaning, Hindi, examples and synonyms.
            </p>
          )}

          {cards.length > 0 ? (
            <>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h3 className="text-xl font-black text-slate-800 dark:text-slate-100">{result.word}</h3>
                {result.baseForm && (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Base form: <b>{result.baseForm}</b>
                    {saveAs !== result.baseForm ? (
                      <button type="button" className="ml-2 text-indigo-500 hover:underline" onClick={() => { setSaveAs(result.baseForm); setFormKey((k) => k + 1); }}>Save as “{result.baseForm}”</button>
                    ) : (
                      <button type="button" className="ml-2 text-indigo-500 hover:underline" onClick={() => { setSaveAs(result.word); setFormKey((k) => k + 1); }}>Save as “{result.word}”</button>
                    )}
                  </span>
                )}
                <span className="text-xs text-slate-400 ml-auto">Tap the meaning(s) you want to save</span>
              </div>

              <div className="grid sm:grid-cols-2 gap-2" role="listbox" aria-multiselectable="true" aria-label="Meanings">
                {cards.map((o, i) => {
                  const on = picked.includes(i);
                  if (o.source === "summary") {
                    return (
                      <button
                        key="summary"
                        type="button"
                        role="option"
                        aria-selected={on}
                        onClick={() => toggle(i)}
                        className={`sm:col-span-2 text-left rounded-2xl border p-4 transition ${
                          on
                            ? "border-indigo-400 bg-indigo-50 ring-2 ring-indigo-300 dark:border-indigo-400/60 dark:bg-indigo-500/10 dark:ring-indigo-500/30"
                            : "border-indigo-200 bg-gradient-to-br from-indigo-50/70 to-white hover:border-indigo-300 dark:border-indigo-500/25 dark:from-indigo-500/10 dark:to-transparent"
                        }`}
                      >
                        <span className="flex items-center gap-1.5 mb-2">
                          <span className={`w-5 h-5 rounded-full border-2 flex items-center justify-center text-[11px] font-black ${on ? "bg-indigo-500 border-indigo-500 text-white" : "border-slate-300 dark:border-white/20 text-transparent"}`} aria-hidden="true">
                            {on ? picked.indexOf(i) + 1 : "·"}
                          </span>
                          <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-300">✨ Main meaning</span>
                          {o.partOfSpeech && <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${POS_TONE[o.partOfSpeech] || "bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300"}`}>{o.partOfSpeech}</span>}
                        </span>
                        <span className="block text-[17px] leading-snug text-slate-800 dark:text-slate-100">
                          <b>{result.word}</b> means <span className="font-semibold text-indigo-700 dark:text-indigo-200">{o.meaning}</span>.
                        </span>
                        {o.hindi && <span className="block mt-1.5 text-[15px] text-slate-700 dark:text-slate-200"><b>हिंदी:</b> {o.hindi}</span>}
                        {o.examples?.length > 0 && (
                          <span className="block mt-2 space-y-0.5">
                            {o.examples.map((ex, j) => <span key={j} className="block text-[13px] italic text-slate-600 dark:text-slate-300">• {ex}</span>)}
                          </span>
                        )}
                        {o.synonyms?.length > 0 && (
                          <span className="flex flex-wrap gap-1 mt-2">
                            <b className="text-[11px] text-emerald-600 dark:text-emerald-400 mr-1 self-center">Synonyms</b>
                            {o.synonyms.map((x) => <span key={x} className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">{x}</span>)}
                          </span>
                        )}
                      </button>
                    );
                  }
                  return (
                    <button
                      key={i}
                      type="button"
                      role="option"
                      aria-selected={on}
                      onClick={() => toggle(i)}
                      className={`text-left rounded-xl border p-3 transition ${
                        on
                          ? "border-indigo-400 bg-indigo-50 ring-2 ring-indigo-300 dark:border-indigo-400/60 dark:bg-indigo-500/10 dark:ring-indigo-500/30"
                          : "border-slate-200 dark:border-white/10 hover:border-indigo-300 hover:bg-slate-50 dark:hover:bg-white/5"
                      }`}
                    >
                      <span className="flex items-center gap-1.5 mb-1">
                        <span className={`w-5 h-5 rounded-full border-2 flex items-center justify-center text-[11px] font-black ${on ? "bg-indigo-500 border-indigo-500 text-white" : "border-slate-300 dark:border-white/20 text-transparent"}`} aria-hidden="true">
                          {on ? picked.indexOf(i) + 1 : "·"}
                        </span>
                        {o.partOfSpeech && <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${POS_TONE[o.partOfSpeech] || "bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300"}`}>{o.partOfSpeech}</span>}
                        <span className="text-[10px] text-slate-400 ml-auto">{o.source === "ai" ? "✨ simple" : "📕 dictionary"}</span>
                      </span>
                      <span className="block text-[14px] text-slate-800 dark:text-slate-100 font-medium">{o.meaning}</span>
                      {o.hindi && <span className="block text-[13px] text-slate-600 dark:text-slate-300 mt-0.5">हिंदी: {o.hindi}</span>}
                      {o.example && <span className="block text-xs italic text-slate-500 dark:text-slate-400 mt-1">“{o.example}”</span>}
                      {(o.synonyms?.length > 0 || o.antonyms?.length > 0) && (
                        <span className="block text-[11px] mt-1.5 text-slate-500 dark:text-slate-400">
                          {o.synonyms?.length > 0 && <><b className="text-emerald-600 dark:text-emerald-400">Syn:</b> {o.synonyms.slice(0, 4).join(", ")} </>}
                          {o.antonyms?.length > 0 && <><b className="text-rose-600 dark:text-rose-400">Ant:</b> {o.antonyms.slice(0, 3).join(", ")}</>}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {draft ? (
                <div className="rounded-2xl border border-indigo-200 dark:border-indigo-500/30 p-3 sm:p-4 space-y-2">
                  <p className="text-xs font-semibold text-indigo-600 dark:text-indigo-300">
                    Check and save — {chosen.length} meaning{chosen.length === 1 ? "" : "s"} selected. You can edit anything before saving.
                  </p>
                  <WordForm key={formKey} initial={draft} onSubmit={save} submitLabel="💾 Save to my words" />
                </div>
              ) : (
                <p className="text-center text-sm text-slate-400 py-2">👆 Tap a meaning to save it (tap more than one to save several).</p>
              )}
            </>
          ) : (
            <div className="text-center py-6 text-sm text-slate-500 dark:text-slate-400">
              <p className="text-3xl mb-2">🤔</p>
              No meanings found for “{result.word}”.
              {result.baseForm && (
                <> Did you mean <button type="button" className="text-indigo-500 font-semibold hover:underline" onClick={() => { setQ(result.baseForm); search(result.baseForm); }}>{result.baseForm}</button>?</>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
