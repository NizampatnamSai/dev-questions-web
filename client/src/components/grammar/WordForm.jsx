import { useState } from "react";
import Select from "../Select";
import { PARTS_OF_SPEECH, LIMITS, listToText } from "../../utils/grammarParse";

const POS_OPTIONS = [
  { value: "", label: "— Not specified —" },
  ...PARTS_OF_SPEECH.map((p) => ({ value: p, label: p[0].toUpperCase() + p.slice(1) })),
];

const fromWord = (w) => ({
  word: w?.word ?? "",
  meaning: w?.meaning ?? "",
  partOfSpeech: w?.partOfSpeech ?? "",
  example: w?.example ?? "",
  synonyms: listToText(w?.synonyms),
  antonyms: listToText(w?.antonyms),
  notes: w?.notes ?? "",
});

const todayIST = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

export function formatDate(d) {
  if (!d) return "—";
  const [y, m, day] = String(d).slice(0, 10).split("-").map(Number);
  if (!y) return d;
  return new Date(y, m - 1, day).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function Field({ label, required, hint, children, className = "" }) {
  return (
    <div className={className}>
      <label className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1 block">
        {label} {required && <span className="text-red-500">*</span>}
        {hint && <span className="font-normal text-slate-400 ml-1">{hint}</span>}
      </label>
      {children}
    </div>
  );
}

/**
 * Add / edit form for a single word. `onSubmit(values)` must return a
 * promise; it resolves to truthy on success (the form then resets when
 * `resetOnSuccess`), and server errors are surfaced by the caller.
 */
export default function WordForm({ initial, onSubmit, onCancel, submitLabel = "Save Word", resetOnSuccess = false, autoFocus = false }) {
  const [values, setValues] = useState(() => fromWord(initial));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const set = (k) => (e) => {
    const v = e?.target ? e.target.value : e;
    setValues((s) => ({ ...s, [k]: v }));
    if (errors[k]) setErrors((s) => ({ ...s, [k]: undefined }));
  };

  const validate = () => {
    const e = {};
    if (!values.word.trim()) e.word = "Word is required";
    else if (values.word.trim().length > LIMITS.word) e.word = `At most ${LIMITS.word} characters`;
    if (!values.meaning.trim()) e.meaning = "Meaning is required";
    else if (values.meaning.trim().length > LIMITS.meaning) e.meaning = `At most ${LIMITS.meaning} characters`;
    if (values.example.length > LIMITS.example) e.example = `At most ${LIMITS.example} characters`;
    if (values.notes.length > LIMITS.notes) e.notes = `At most ${LIMITS.notes} characters`;
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async (ev) => {
    ev.preventDefault();
    if (saving || !validate()) return;
    setSaving(true);
    try {
      const ok = await onSubmit({
        ...values,
        word: values.word.trim(),
        meaning: values.meaning.trim(),
      });
      if (ok && resetOnSuccess) {
        setValues(fromWord(null));
        setErrors({});
      }
    } finally {
      setSaving(false);
    }
  };

  const errCls = (k) => (errors[k] ? " !border-red-400 focus:!border-red-400" : "");

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label="Word" required className="sm:col-span-2">
          <input
            className={"input-light" + errCls("word")}
            value={values.word}
            onChange={set("word")}
            placeholder="e.g. Benevolent"
            maxLength={LIMITS.word + 20}
            autoFocus={autoFocus}
          />
          {errors.word && <p className="text-xs text-red-500 mt-1">{errors.word}</p>}
        </Field>
        <Field label="Part of Speech">
          <Select variant="input" value={values.partOfSpeech} onChange={set("partOfSpeech")} options={POS_OPTIONS} ariaLabel="Part of speech" />
        </Field>
      </div>

      <Field label="Meaning / Definition" required>
        <textarea
          className={"input-light min-h-[72px] resize-y" + errCls("meaning")}
          value={values.meaning}
          onChange={set("meaning")}
          placeholder="Kind and generous."
          rows={2}
        />
        {errors.meaning && <p className="text-xs text-red-500 mt-1">{errors.meaning}</p>}
      </Field>

      <Field label="Example Sentence" hint="(optional)">
        <textarea
          className={"input-light resize-y" + errCls("example")}
          value={values.example}
          onChange={set("example")}
          placeholder="A benevolent donor funded the new library."
          rows={2}
        />
        {errors.example && <p className="text-xs text-red-500 mt-1">{errors.example}</p>}
      </Field>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Synonyms" hint="(comma separated)">
          <input className="input-light" value={values.synonyms} onChange={set("synonyms")} placeholder="kind, charitable, generous" />
        </Field>
        <Field label="Antonyms" hint="(comma separated)">
          <input className="input-light" value={values.antonyms} onChange={set("antonyms")} placeholder="malevolent, cruel" />
        </Field>
      </div>

      <Field label="Additional Notes" hint="(optional)">
        <textarea
          className={"input-light resize-y" + errCls("notes")}
          value={values.notes}
          onChange={set("notes")}
          placeholder="Usage tips, mnemonics, source…"
          rows={2}
        />
        {errors.notes && <p className="text-xs text-red-500 mt-1">{errors.notes}</p>}
      </Field>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <p className="text-xs text-slate-400">
          📅 Date added: <span className="font-semibold text-slate-500 dark:text-slate-300">{formatDate(initial?.dateAdded || todayIST())}</span>
          {!initial && <span className="ml-1">(automatic)</span>}
        </p>
        <div className="flex gap-2">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 text-sm rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors"
            >
              Cancel
            </button>
          )}
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? (
              <>
                <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" /> Saving…
              </>
            ) : (
              submitLabel
            )}
          </button>
        </div>
      </div>
    </form>
  );
}
