import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import WordForm, { formatDate } from "./WordForm";
import Highlight from "./Highlight";

function Section({ label, children }) {
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">{label}</p>
      {children}
    </div>
  );
}

function Chips({ items, tone }) {
  if (!items?.length) return <p className="text-sm text-slate-400">—</p>;
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((s) => (
        <span key={s} className={`text-xs px-2 py-0.5 rounded-full font-medium ${tone}`}>{s}</span>
      ))}
    </div>
  );
}

/**
 * Detail view for one word, switching in place to an edit form.
 * onSave(values) → Promise<boolean>; onDelete() asks for confirmation itself.
 */
export default function WordDetailModal({ word, startInEdit = false, query = "", onClose, onSave, onDelete, readOnly = false }) {
  const [editing, setEditing] = useState(startInEdit);

  useEffect(() => { setEditing(startInEdit); }, [word?.id, startInEdit]);

  useEffect(() => {
    if (!word) return;
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [word, onClose]);

  return (
    <AnimatePresence>
      {word && (
        <motion.div
          key="wd-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.98 }}
            transition={{ duration: 0.18 }}
            className="glass-card w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto p-5 sm:p-6 rounded-b-none sm:rounded-b-2xl shadow-2xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={editing ? `Edit ${word.word}` : word.word}
          >
            <div className="flex items-start justify-between gap-3 mb-4">
              <div className="min-w-0">
                {editing ? (
                  <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">Edit word</h2>
                ) : (
                  <>
                    <h2 className="text-2xl font-bold text-slate-800 dark:text-slate-100 break-words">
                      <Highlight text={word.word} query={query} />
                    </h2>
                    <div className="flex items-center gap-2 mt-1 flex-wrap">
                      {word.partOfSpeech && (
                        <span className="text-[11px] px-2 py-0.5 rounded-full font-semibold bg-indigo-100 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 capitalize">
                          {word.partOfSpeech}
                        </span>
                      )}
                      <span className="text-[11px] text-slate-400">Added {formatDate(word.dateAdded)}</span>
                    </div>
                  </>
                )}
              </div>
              <button onClick={onClose} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xl leading-none" aria-label="Close">✕</button>
            </div>

            {editing ? (
              <WordForm
                key={word.id}
                initial={word}
                submitLabel="Save Changes"
                autoFocus
                onCancel={() => (startInEdit ? onClose() : setEditing(false))}
                onSubmit={async (v) => {
                  const ok = await onSave(v);
                  if (ok) setEditing(false);
                  return ok;
                }}
              />
            ) : (
              <div className="space-y-4">
                <Section label="Meaning">
                  <p className="text-[15px] text-slate-700 dark:text-slate-200 whitespace-pre-line">
                    <Highlight text={word.meaning} query={query} />
                  </p>
                </Section>
                <Section label="Example">
                  {word.example ? (
                    <p className="text-sm italic text-slate-600 dark:text-slate-300 whitespace-pre-line border-l-2 border-indigo-300 dark:border-indigo-500/50 pl-3">
                      <Highlight text={word.example} query={query} />
                    </p>
                  ) : (
                    <p className="text-sm text-slate-400">—</p>
                  )}
                </Section>
                <div className="grid sm:grid-cols-2 gap-4">
                  <Section label="Synonyms">
                    <Chips items={word.synonyms} tone="bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" />
                  </Section>
                  <Section label="Antonyms">
                    <Chips items={word.antonyms} tone="bg-rose-100 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300" />
                  </Section>
                </div>
                <Section label="Additional notes">
                  <p className="text-sm text-slate-600 dark:text-slate-300 whitespace-pre-line">{word.notes || <span className="text-slate-400">—</span>}</p>
                </Section>
                <Section label="Date added">
                  <p className="text-sm text-slate-600 dark:text-slate-300">{formatDate(word.dateAdded)}</p>
                </Section>

                {!readOnly && (
                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-white/5">
                  <button
                    onClick={onDelete}
                    className="px-4 py-2 text-sm rounded-xl bg-red-50 dark:bg-red-900/20 text-red-500 hover:bg-red-100 dark:hover:bg-red-900/30 font-semibold transition"
                  >
                    🗑 Delete
                  </button>
                  <button onClick={() => setEditing(true)} className="btn-primary">✏️ Edit</button>
                </div>
                )}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
