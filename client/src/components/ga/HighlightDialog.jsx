import { useEffect, useState } from "react";
import { CATEGORIES, DEFAULT_CATEGORY, COLORS, COLOR_IDS, EXAMS } from "./gaModel";
import { Field, Modal, btn, inputCls } from "./ui";

/**
 * Create or edit a highlight. `value` = { text, color, category, examRelevance,
 * note, page } — `id` present when editing. For a manual note on a scanned
 * page (no selectable text) the text box is editable.
 */
export default function HighlightDialog({ open, value, editableText, onClose, onSave, onDelete, saving }) {
  const [v, setV] = useState(value || {});
  useEffect(() => { if (open) setV({ color: "yellow", category: DEFAULT_CATEGORY, examRelevance: [], note: "", text: "", ...value }); }, [open, value]);
  const set = (k, x) => setV((s) => ({ ...s, [k]: x }));
  const toggleExam = (id) => set("examRelevance", v.examRelevance?.includes(id) ? v.examRelevance.filter((e) => e !== id) : [...(v.examRelevance || []), id]);
  const editing = !!v.id;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Highlight · page ${v.page}` : editableText ? `Add a note to page ${v.page}` : `Save highlight · page ${v.page}`}
      labelledBy="ga-hl-title"
      footer={
        <>
          {editing && onDelete && <button type="button" className={`${btn.ghost} text-red-600 dark:text-red-400 mr-auto`} onClick={() => onDelete(v)}>🗑 Remove highlight</button>}
          <button type="button" className={btn.secondary} onClick={onClose}>Cancel</button>
          <button type="button" className={btn.primary} disabled={saving || !(v.text || "").trim()} onClick={() => onSave(v)}>{saving ? "Saving…" : "Save"}</button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label={editableText ? "What's important on this page" : "Highlighted text"} required={editableText}>
          {(id) => editableText || editing ? (
            <textarea id={id} rows={editableText ? 4 : 3} className={inputCls} value={v.text || ""} onChange={(e) => set("text", e.target.value)} maxLength={5000} placeholder="e.g. RBI kept repo rate at 5.50%" />
          ) : (
            <blockquote id={id} className={`text-sm leading-relaxed text-slate-700 dark:text-slate-200 border-l-4 ${COLORS[v.color]?.bar || "border-yellow-400"} pl-3 py-1 max-h-40 overflow-y-auto`}>{v.text}</blockquote>
          )}
        </Field>

        <fieldset>
          <legend className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">Colour</legend>
          <div className="flex gap-2">
            {COLOR_IDS.map((c) => (
              <button key={c} type="button" onClick={() => set("color", c)} aria-pressed={v.color === c} aria-label={COLORS[c].label}
                className={`w-8 h-8 rounded-full ${COLORS[c].dot} ring-offset-2 dark:ring-offset-slate-900 ${v.color === c ? "ring-2 ring-slate-700 dark:ring-white" : ""}`} />
            ))}
          </div>
        </fieldset>

        <Field label="Category">
          {(id) => (
            <select id={id} className={inputCls} value={v.category} onChange={(e) => set("category", e.target.value)}>
              {(v.category && !CATEGORIES.includes(v.category) ? [v.category, ...CATEGORIES] : CATEGORIES).map((c) => <option key={c}>{c}</option>)}
            </select>
          )}
        </Field>

        <fieldset>
          <legend className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">Relevant for exams</legend>
          <div className="flex flex-wrap gap-1.5">
            {EXAMS.filter((e) => e.id !== "other").map((e) => (
              <button key={e.id} type="button" onClick={() => toggleExam(e.id)} aria-pressed={v.examRelevance?.includes(e.id)}
                className={`px-2.5 py-1 rounded-full text-[11.5px] font-semibold border ${v.examRelevance?.includes(e.id) ? "bg-amber-600 border-amber-600 text-white" : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"}`}>
                {e.name}
              </button>
            ))}
          </div>
        </fieldset>

        <Field label="Personal note">
          {(id) => <textarea id={id} rows={2} className={inputCls} value={v.note || ""} onChange={(e) => set("note", e.target.value)} maxLength={3000} placeholder="Optional — why it matters, a mnemonic, a related static GK fact…" />}
        </Field>
      </div>
    </Modal>
  );
}
