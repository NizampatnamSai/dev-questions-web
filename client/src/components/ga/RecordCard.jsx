import { useState } from "react";
import toast from "react-hot-toast";
import { ga, pageImageWith, recordImageWith } from "./gaApi";
import { CATEGORIES, PRIORITIES, RATED_EXAMS, apiError, examName } from "./gaModel";
import { Field, Modal, btn, inputCls } from "./ui";

// One current-affairs item. The text is the PDF's own wording; the category
// and priorities are labels the user can change.

export function PriorityBadge({ level, exam }) {
  const p = PRIORITIES[level];
  if (!p) return <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500">Not rated</span>;
  return <span title={`${p.label} for ${examName(exam)} — a preparation priority, not a prediction`} className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${p.cls}`}>{p.dot} {p.label}</span>;
}

function EditDialog({ record, exam, onClose, onSaved }) {
  const [category, setCategory] = useState(record.category || CATEGORIES[CATEGORIES.length - 1]);
  const [pr, setPr] = useState({ ...record.priorities });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    const body = {};
    if (category !== record.category) body.category = category;
    const changed = Object.fromEntries(Object.entries(pr).filter(([e, v]) => record.priorities?.[e] !== v));
    if (Object.keys(changed).length) body.priorities = changed;
    if (!Object.keys(body).length) { onClose(); return; }
    setSaving(true);
    try { onSaved(await ga.editRecord(record.id, body)); toast.success("Saved"); onClose(); }
    catch (err) { toast.error(apiError(err)); } finally { setSaving(false); }
  };
  return (
    <Modal open onClose={onClose} title="Category & priority" labelledBy="ga-rec-edit"
      footer={<><button type="button" className={btn.secondary} onClick={onClose}>Cancel</button><button type="button" className={btn.primary} disabled={saving} onClick={save}>{saving ? "Saving…" : "Save"}</button></>}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-300 line-clamp-4">{record.description}</p>
        <Field label="Category">
          {(id) => <select id={id} className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>}
        </Field>
        <div>
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">Priority for each exam</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {RATED_EXAMS.map((e) => (
              <label key={e} className={`flex items-center gap-2 text-[12.5px] ${e === exam ? "font-bold" : ""}`}>
                <span className="flex-1 text-slate-700 dark:text-slate-200">{examName(e)}</span>
                <select className={`${inputCls} !w-32 !py-1.5`} value={pr[e] || ""} onChange={(ev) => setPr((x) => ({ ...x, [e]: ev.target.value }))}>
                  {!pr[e] && <option value="">Not rated</option>}
                  {Object.entries(PRIORITIES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
              </label>
            ))}
          </div>
          <p className="text-[11px] text-slate-400 mt-2">Your changes are kept when the PDF is categorised again. Priorities guide preparation; they don't predict exam questions.</p>
        </div>
      </div>
    </Modal>
  );
}

export default function RecordCard({ record, exam = "ibps-po", token, onOpen, onChange, showSource = true }) {
  const [editing, setEditing] = useState(false);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [imgOk, setImgOk] = useState(true);
  const verify = [...(record.verifyFigures || []), ...(record.verifyNames || [])];

  const toggleHighlight = async () => {
    setBusy(true);
    try {
      if (record.highlightId) { await ga.removeHighlight(record.highlightId); onChange({ ...record, highlightId: null }); toast("Highlight removed"); }
      else { const h = await ga.highlightRecord(record.id); onChange({ ...record, highlightId: h.id }); toast.success("Saved to My Highlights"); }
    } catch (err) { toast.error(apiError(err)); } finally { setBusy(false); }
  };

  return (
    <article className={`rounded-2xl border bg-white dark:bg-slate-900/60 p-4 flex flex-col gap-2 ${record.highlightId ? "border-yellow-400 dark:border-yellow-600" : "border-slate-200 dark:border-slate-800"}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <PriorityBadge level={record.priorities?.[exam]} exam={exam} />
        {(record.categories?.length ? record.categories : [record.category || "Not categorised"]).map((c, i) => (
          <span key={c} className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${i === 0 ? "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200" : "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"}`}>{c}</span>
        ))}
        {record.eventDate && <span className="text-[10px] font-semibold text-slate-500">📅 {new Date(`${record.eventDate}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</span>}
      </div>
      {record.heading && <h4 className="text-[14px] font-bold text-slate-800 dark:text-slate-100">{record.heading}</h4>}
      <p className="text-[14px] leading-relaxed text-slate-800 dark:text-slate-100">{record.description}</p>
      {record.hasImage && token && imgOk && (
        <button type="button" onClick={() => setPreview(true)} className="block w-full rounded-xl overflow-hidden border border-slate-100 dark:border-slate-800 bg-white" aria-label={`View this item on page ${record.page}`}>
          <img src={recordImageWith(token, record.id)} alt="" loading="lazy" onError={() => setImgOk(false)} className="w-full max-h-44 object-contain" />
        </button>
      )}
      {(record.figures?.length > 0 || record.names?.length > 0 || record.organizations?.length > 0 || record.locations?.length > 0) && (
        <div className="flex flex-wrap gap-1 text-[10.5px]">
          {record.figures?.map((x) => <span key={`f${x}`} className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 font-semibold">{x}</span>)}
          {record.names?.map((x) => <span key={`n${x}`} className="px-1.5 py-0.5 rounded bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300">👤 {x}</span>)}
          {record.organizations?.map((x) => <span key={`o${x}`} className="px-1.5 py-0.5 rounded bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300">🏢 {x}</span>)}
          {record.locations?.map((x) => <span key={`l${x}`} className="px-1.5 py-0.5 rounded bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300">📍 {x}</span>)}
        </div>
      )}
      {verify.length > 0 && <p className="text-[11px] text-amber-700 dark:text-amber-300">⚠️ Check on the page: {verify.join(", ")} — the two OCR readings differ.</p>}
      <div className="mt-auto pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-1">
        <span className="flex-1 min-w-[130px] text-[11px] text-slate-400">
          {showSource ? `${record.sourceName || record.source} · ${record.periodLabel} · ` : ""}page {record.page}{record.ocrConfidence ? ` · OCR ${record.ocrConfidence}%` : ""}
        </span>
        <button type="button" className={btn.ghost} onClick={() => onOpen({ id: record.pdfId }, record.page)}>📖 p.{record.page}</button>
        <button type="button" className={`${btn.ghost} ${record.highlightId ? "text-yellow-700 dark:text-yellow-300" : ""}`} disabled={busy} aria-pressed={!!record.highlightId} onClick={toggleHighlight}>🖍 {record.highlightId ? "Highlighted" : "Highlight"}</button>
        <button type="button" className={btn.ghost} onClick={() => setEditing(true)}>Edit</button>
      </div>
      {editing && <EditDialog record={record} exam={exam} onClose={() => setEditing(false)} onSaved={(r) => onChange({ ...record, ...r, highlightId: record.highlightId })} />}
      {preview && (
        <Modal open onClose={() => setPreview(false)} title={`Page ${record.page}`} labelledBy="ga-rec-img" wide>
          <img src={pageImageWith(token, record.pdfId, record.page)} alt={`Original page ${record.page}`} className="w-full rounded-lg" />
        </Modal>
      )}
    </article>
  );
}
