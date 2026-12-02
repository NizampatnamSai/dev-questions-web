import { useEffect, useState } from "react";
import api from "../../api/axios";

// Descriptive (essay / letter) support for Mains mocks: the typed-answer box
// used while sitting the paper, and the AI evaluation shown with the results.

const KINDS = {
  essay: { label: "Essay", placeholder: "Introduction…\n\nBody…\n\nConclusion…" },
  letter: { label: "Letter", placeholder: "Sender's address\nDate\nReceiver's address\nSubject:\nSalutation,\nBody…\nClosing,\nName" },
  email: { label: "Email", placeholder: "To:\nSubject:\n\nDear …,\n\nBody…\n\nRegards,\nName" },
  situation: { label: "Situation analysis", placeholder: "The issue…\n\nOptions considered…\n\nWhat I would do, and why…" },
  report: { label: "Report", placeholder: "Title\nTo / From / Date\n\nBackground…\nFindings…\nRecommendations…" },
  precis: { label: "Précis", placeholder: "Title\n\nThe passage in about one third of its length, in your own words…" },
  comprehension: { label: "Comprehension", placeholder: "(a) …\n(b) …\n(c) …" },
};
const kindOf = (q) => KINDS[q.kind] || KINDS.essay;

const words = (t) => (t || "").trim().split(/\s+/).filter(Boolean).length;

/** Typed answer with a live word count against the limit. */
export function DescriptiveAnswer({ question, value, onChange, disabled = false }) {
  const n = words(value);
  const limit = question.wordLimit || 250;
  const tone = n === 0 ? "text-slate-400" : n < limit * 0.8 ? "text-amber-600" : n > limit * 1.2 ? "text-red-600" : "text-emerald-600";
  return (
    <div className="space-y-2">
      <p className="text-[11px] font-bold uppercase tracking-wider text-indigo-500">
        {kindOf(question).label} · about {limit} words · {question.marks} marks
      </p>
      <label className="block">
        <span className="sr-only">Your {question.kind || "answer"}</span>
        <textarea
          value={value || ""}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          rows={14}
          spellCheck={false}
          placeholder={kindOf(question).placeholder}
          className="w-full text-[14px] leading-relaxed px-4 py-3 rounded-2xl border-2 border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:border-amber-500 focus:outline-none resize-y"
        />
      </label>
      <div className="flex items-center justify-between text-[12px]">
        <span className={`font-bold tabular-nums ${tone}`}>{n} / {limit} words</span>
        <span className="text-slate-400">Spell-check is off, as in the exam. Evaluated by AI after you submit.</span>
      </div>
    </div>
  );
}

/**
 * Sends the typed answers for evaluation once results are shown, and renders
 * the scores. `onEvaluated(total, max)` lets the parent add it to the Mains total.
 */
export function DescriptiveEvaluation({ questions, answers, examLabel, onEvaluated }) {
  const [state, setState] = useState({ status: "loading", data: null, error: null });
  const key = questions.map((q) => `${q.id}:${(answers[q.id] || "").length}`).join("|");

  useEffect(() => {
    let alive = true;
    setState({ status: "loading", data: null, error: null });
    api
      .post("/study/ibps-po/evaluate-descriptive", {
        exam: examLabel,
        items: questions.map((q) => ({
          id: q.id, kind: q.kind || "essay", prompt: q.passage ? `${q.question}\n\nPassage: ${q.passage}` : q.question, answer: answers[q.id] || "",
          maxMarks: q.marks, wordLimit: q.wordLimit || 250,
        })),
      })
      .then(({ data }) => {
        if (!alive) return;
        setState({ status: "done", data, error: null });
        onEvaluated?.(data.total, data.maxTotal);
      })
      .catch((err) => {
        if (!alive) return;
        setState({ status: "error", data: null, error: err?.response?.data?.detail || "Couldn't evaluate the descriptive answers." });
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const qualifying = questions.some((q) => q.qualifying);
  return (
    <div className="bg-white dark:bg-slate-800/80 border border-indigo-200 dark:border-indigo-900/60 rounded-3xl p-5 space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="font-bold text-sm text-slate-800 dark:text-slate-100">✍️ Descriptive paper</h4>
        {state.status === "done" && (
          <p className="text-sm font-black text-indigo-600 dark:text-indigo-300 tabular-nums">
            {state.data.total} / {state.data.maxTotal}
            <span className="ml-1 text-[10px] font-bold uppercase text-amber-600">AI estimate{qualifying ? " · qualifying" : ""}</span>
          </p>
        )}
      </div>
      {state.status === "loading" && (
        <p className="text-[12.5px] text-slate-500 flex items-center gap-2" role="status">
          <span className="w-3.5 h-3.5 rounded-full border-2 border-slate-300 border-t-indigo-500 animate-spin" aria-hidden="true" />
          Evaluating your answers…
        </p>
      )}
      {state.status === "error" && <p className="text-[12.5px] text-red-600" role="alert">{state.error}</p>}
      {state.status === "done" &&
        questions.map((q) => {
          const r = state.data.items.find((x) => x.id === q.id);
          if (!r) return null;
          return (
            <div key={q.id} className="rounded-2xl border border-slate-200 dark:border-slate-700 p-4 space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{kindOf(q).label} · {r.words} words</p>
                <p className="text-sm font-black tabular-nums text-slate-800 dark:text-slate-100">{r.score} / {r.maxMarks}</p>
              </div>
              <p className="text-[12.5px] text-slate-600 dark:text-slate-300 italic whitespace-pre-line">{q.question}</p>
              {r.feedback && <p className="text-[13px] text-slate-700 dark:text-slate-200">{r.feedback}</p>}
              <div className="grid sm:grid-cols-2 gap-3 text-[12px]">
                {r.strengths?.length > 0 && (
                  <ul className="space-y-0.5">
                    <li className="font-bold text-emerald-600">Strengths</li>
                    {r.strengths.map((x, i) => <li key={i} className="text-slate-600 dark:text-slate-300">✓ {x}</li>)}
                  </ul>
                )}
                {r.improvements?.length > 0 && (
                  <ul className="space-y-0.5">
                    <li className="font-bold text-amber-600">Improve</li>
                    {r.improvements.map((x, i) => <li key={i} className="text-slate-600 dark:text-slate-300">→ {x}</li>)}
                  </ul>
                )}
              </div>
            </div>
          );
        })}
      <p className="text-[11px] text-slate-400">
        Marked by AI against the usual rubric (content, structure / format, language, word limit). Treat it as a practice estimate — the real paper is marked by examiners.
      </p>
    </div>
  );
}
