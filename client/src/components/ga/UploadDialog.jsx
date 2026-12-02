import { useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { ga } from "./gaApi";
import { MONTHS, SOURCES, apiError, daysInMonth, fmtBytes, isoDate, majorityMonth, parseIso, sourceLabel, periodText } from "./gaModel";
import { Field, Modal, ProgressBar, btn, inputCls } from "./ui";

const MAX_MB = 40;
const thisYear = new Date().getFullYear();
const YEARS = Array.from({ length: 8 }, (_, i) => thisYear + 1 - i);

function initialForm(pdf, preset) {
  if (pdf) {
    return {
      source: pdf.source, sourceName: pdf.sourceName || "", type: pdf.type,
      startDate: pdf.startDate, endDate: pdf.endDate, month: pdf.month, year: pdf.year,
      title: pdf.title || "", description: pdf.description || "", monthTouched: true,
    };
  }
  const now = new Date();
  return {
    source: "Adda247", sourceName: "", type: preset?.type || "weekly",
    startDate: "", endDate: "", month: preset?.month || now.getMonth() + 1, year: preset?.year || now.getFullYear(),
    title: "", description: "", monthTouched: false,
  };
}

/**
 * mode: "upload" (new PDF) | "edit" (details only) | "replace" (swap the file).
 * onDone(pdf) is called with the saved record.
 */
export default function UploadDialog({ open, mode = "upload", pdf, preset, onClose, onDone, onOpenExisting }) {
  const [form, setForm] = useState(() => initialForm(pdf, preset));
  const [file, setFile] = useState(null);
  const [errors, setErrors] = useState({});
  const [progress, setProgress] = useState(null); // 0-100 while uploading
  const [busy, setBusy] = useState(false);
  const [dup, setDup] = useState(null); // { kind, message, existing }
  const [drag, setDrag] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => {
    if (open) {
      setForm(initialForm(pdf, preset));
      setFile(null); setErrors({}); setProgress(null); setBusy(false); setDup(null);
    }
  }, [open, pdf, preset]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const showMeta = mode !== "replace";
  const showFile = mode !== "edit";

  // Weekly: picking a start date fills a 7-day range and the month it mostly
  // falls in (still editable). Monthly: the range is the whole month.
  const onStart = (v) => {
    setForm((f) => {
      const next = { ...f, startDate: v };
      const s = parseIso(v);
      if (s && (!f.endDate || parseIso(f.endDate) < s)) {
        const e = new Date(s); e.setDate(e.getDate() + 6); next.endDate = isoDate(e);
      }
      return autoMonth(next);
    });
  };
  const autoMonth = (f) => {
    if (f.type !== "weekly" || f.monthTouched) return f;
    const s = parseIso(f.startDate), e = parseIso(f.endDate);
    if (!s || !e || e < s) return f;
    const { year, month } = majorityMonth(s, e);
    return { ...f, year, month };
  };

  const monthlyRange = useMemo(() => {
    const y = Number(form.year), m = Number(form.month);
    return { start: `${y}-${String(m).padStart(2, "0")}-01`, end: `${y}-${String(m).padStart(2, "0")}-${daysInMonth(y, m)}` };
  }, [form.year, form.month]);

  const pickFile = (f) => {
    if (!f) return;
    const okType = f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf");
    if (!okType) { setErrors((e) => ({ ...e, file: "Only PDF files are supported." })); return; }
    if (f.size > MAX_MB * 1024 * 1024) { setErrors((e) => ({ ...e, file: `This file is ${fmtBytes(f.size)} — the limit is ${MAX_MB} MB.` })); return; }
    if (f.size === 0) { setErrors((e) => ({ ...e, file: "The file is empty." })); return; }
    setErrors((e) => ({ ...e, file: undefined }));
    setFile(f);
  };

  const validate = () => {
    const e = {};
    if (showMeta) {
      if (form.source === "Other" && !form.sourceName.trim()) e.sourceName = "Name the source.";
      if (form.type === "weekly") {
        if (!form.startDate) e.startDate = "Pick the start date.";
        if (!form.endDate) e.endDate = "Pick the end date.";
        if (form.startDate && form.endDate && form.endDate < form.startDate) e.endDate = "End date is before the start date.";
        if (form.startDate && form.endDate && (parseIso(form.endDate) - parseIso(form.startDate)) / 86400000 > 20) e.endDate = "A weekly PDF should cover at most ~3 weeks.";
      }
      if (!form.month || !form.year) e.month = "Pick the month and year.";
    }
    if (showFile && !file) e.file = "Choose a PDF file.";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const metaPayload = () => {
    const isMonthly = form.type === "monthly";
    return {
      source: form.source,
      sourceName: form.source === "Other" ? form.sourceName.trim() : "",
      type: form.type,
      startDate: isMonthly ? monthlyRange.start : form.startDate,
      endDate: isMonthly ? monthlyRange.end : form.endDate,
      month: Number(form.month),
      year: Number(form.year),
      title: form.title.trim(),
      description: form.description.trim(),
    };
  };

  const submit = async (replaceId = "") => {
    if (!validate()) return;
    setBusy(true); setDup(null);
    const onUploadProgress = (e) => setProgress(e.total ? (e.loaded / e.total) * 100 : null);
    try {
      let saved;
      if (mode === "edit") {
        saved = await ga.edit(pdf.id, metaPayload());
        toast.success("Details updated");
      } else if (mode === "replace") {
        const fd = new FormData();
        fd.append("file", file);
        setProgress(0);
        saved = await ga.replaceFile(pdf.id, fd, onUploadProgress);
        toast.success("PDF replaced — re-extracting text");
      } else {
        const fd = new FormData();
        Object.entries(metaPayload()).forEach(([k, v]) => fd.append(k, v));
        if (replaceId) fd.append("replaceId", replaceId);
        fd.append("file", file);
        setProgress(0);
        saved = await ga.upload(fd, onUploadProgress);
        toast.success(replaceId ? "Existing PDF replaced" : "Uploaded — extracting text in the background");
      }
      onDone?.(saved);
      onClose();
    } catch (err) {
      const d = err?.response?.data?.detail;
      if (err?.response?.status === 409 && d?.code === "duplicate") setDup(d);
      else toast.error(apiError(err, "Upload failed — try again."));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const title = mode === "edit" ? "Edit PDF details" : mode === "replace" ? "Replace PDF file" : "Upload Current Affairs PDF";
  const uploading = progress !== null;

  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onClose}
      title={title}
      labelledBy="ga-upload-title"
      wide
      footer={
        <>
          <button type="button" className={btn.secondary} onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className={btn.primary} onClick={() => submit()} disabled={busy}>
            {busy ? (uploading && progress < 100 ? "Uploading…" : "Saving…") : mode === "edit" ? "Save changes" : mode === "replace" ? "Replace file" : "Upload PDF"}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {mode === "replace" && pdf && (
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Replacing the file for <strong>{pdf.title}</strong>. Details, highlights and bookmarks are kept; text and images are re-extracted from the new file.
          </p>
        )}

        {showMeta && (
          <>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Source" required>
                {(id) => (
                  <select id={id} className={inputCls} value={form.source} onChange={(e) => set("source", e.target.value)}>
                    {SOURCES.map((s) => <option key={s}>{s}</option>)}
                  </select>
                )}
              </Field>
              {form.source === "Other" ? (
                <Field label="Source name" required error={errors.sourceName}>
                  {(id) => <input id={id} className={inputCls} value={form.sourceName} maxLength={60} placeholder="e.g. AffairsCloud" onChange={(e) => set("sourceName", e.target.value)} />}
                </Field>
              ) : <div className="hidden sm:block" />}
            </div>

            <fieldset>
              <legend className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">Type <span className="text-red-500">*</span></legend>
              <div className="grid grid-cols-2 gap-2">
                {[{ id: "weekly", label: "📅 Weekly", hint: "One week's news" }, { id: "monthly", label: "🗓️ Monthly", hint: "Whole-month compilation" }].map((t) => (
                  <label key={t.id} className={`cursor-pointer rounded-xl border px-3 py-2.5 transition-colors ${form.type === t.id ? "border-amber-500 bg-amber-50 dark:bg-amber-950/30" : "border-slate-200 dark:border-slate-700 hover:border-amber-300"}`}>
                    <input type="radio" name="ga-type" value={t.id} checked={form.type === t.id} onChange={() => setForm((f) => autoMonth({ ...f, type: t.id }))} className="sr-only" />
                    <span className="block text-sm font-bold text-slate-800 dark:text-slate-100">{t.label}</span>
                    <span className="block text-[11px] text-slate-500">{t.hint}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            {form.type === "weekly" ? (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Start date" required error={errors.startDate}>
                  {(id) => <input id={id} type="date" className={inputCls} value={form.startDate} onChange={(e) => onStart(e.target.value)} />}
                </Field>
                <Field label="End date" required error={errors.endDate}>
                  {(id) => <input id={id} type="date" className={inputCls} value={form.endDate} min={form.startDate || undefined} onChange={(e) => setForm((f) => autoMonth({ ...f, endDate: e.target.value }))} />}
                </Field>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-3">
              <Field label={form.type === "weekly" ? "Belongs to month" : "Month"} required error={errors.month} hint={form.type === "weekly" ? "Auto-filled from the dates — change it if needed." : undefined}>
                {(id) => (
                  <select id={id} className={inputCls} value={form.month} onChange={(e) => setForm((f) => ({ ...f, month: Number(e.target.value), monthTouched: true }))}>
                    {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                  </select>
                )}
              </Field>
              <Field label="Year" required>
                {(id) => (
                  <select id={id} className={inputCls} value={form.year} onChange={(e) => setForm((f) => ({ ...f, year: Number(e.target.value), monthTouched: true }))}>
                    {(YEARS.includes(Number(form.year)) ? YEARS : [Number(form.year), ...YEARS]).map((y) => <option key={y}>{y}</option>)}
                  </select>
                )}
              </Field>
            </div>
            {form.type === "monthly" && (
              <p className="text-[11px] text-slate-500 -mt-2">Date range: {monthlyRange.start} to {monthlyRange.end}</p>
            )}

            <Field label="Title" hint="Leave blank for an automatic title, e.g. “Adda247 Weekly Current Affairs — Week 2 (8–14 Nov 2026)”.">
              {(id) => <input id={id} className={inputCls} value={form.title} maxLength={200} onChange={(e) => set("title", e.target.value)} placeholder="Automatic" />}
            </Field>
            <Field label="Notes / description">
              {(id) => <textarea id={id} rows={2} className={inputCls} value={form.description} maxLength={2000} onChange={(e) => set("description", e.target.value)} placeholder="Optional" />}
            </Field>
          </>
        )}

        {showFile && (
          <Field label="PDF file" required error={errors.file} hint={`PDF only, up to ${MAX_MB} MB.`}>
            {(id) => (
              <div
                onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
                onDragLeave={() => setDrag(false)}
                onDrop={(e) => { e.preventDefault(); setDrag(false); pickFile(e.dataTransfer.files?.[0]); }}
                className={`rounded-xl border-2 border-dashed px-4 py-5 text-center transition-colors ${drag ? "border-amber-500 bg-amber-50 dark:bg-amber-950/20" : "border-slate-200 dark:border-slate-700"}`}
              >
                <input id={id} ref={fileRef} type="file" accept="application/pdf,.pdf" className="sr-only" onChange={(e) => pickFile(e.target.files?.[0])} />
                {file ? (
                  <div className="flex items-center justify-center gap-3 text-sm">
                    <span aria-hidden="true" className="text-2xl">📄</span>
                    <div className="text-left min-w-0">
                      <p className="font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[260px]">{file.name}</p>
                      <p className="text-[11px] text-slate-500">{fmtBytes(file.size)}</p>
                    </div>
                    <button type="button" className={btn.ghost} onClick={() => fileRef.current?.click()} disabled={busy}>Change</button>
                  </div>
                ) : (
                  <button type="button" onClick={() => fileRef.current?.click()} className="w-full text-sm text-slate-600 dark:text-slate-300">
                    <span className="block text-2xl mb-1" aria-hidden="true">⬆️</span>
                    <span className="font-semibold text-amber-700 dark:text-amber-400">Choose a PDF</span> or drag it here
                  </button>
                )}
              </div>
            )}
          </Field>
        )}

        {uploading && <ProgressBar value={progress ?? 0} label={progress >= 100 ? "Saving on server…" : "Uploading"} />}

        {dup && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 p-3 space-y-2" role="alert">
            <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">⚠️ {dup.message}</p>
            {dup.existing && (
              <p className="text-[12.5px] text-amber-900/80 dark:text-amber-200/80">
                Existing: <strong>{dup.existing.title}</strong> · {sourceLabel(dup.existing)} · {periodText(dup.existing)} · uploaded {new Date(dup.existing.uploadedAt).toLocaleDateString("en-IN")}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {dup.kind === "same_period" && mode === "upload" && (
                <button type="button" className={btn.primary} disabled={busy} onClick={() => submit(dup.existing.id)}>Replace existing PDF</button>
              )}
              {dup.existing && onOpenExisting && (
                <button type="button" className={btn.secondary} onClick={() => { onClose(); onOpenExisting(dup.existing); }}>Open existing</button>
              )}
              <button type="button" className={btn.ghost} onClick={() => setDup(null)}>Keep editing</button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
