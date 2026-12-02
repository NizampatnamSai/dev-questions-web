import { useEffect, useState } from "react";
import { btn } from "./ui";

// Interactive MCQ set generated from the user's current-affairs PDFs.
// Answer everything, submit, then see the score, the correct options, a short
// explanation and a link to the exact PDF page each fact came from.

const L = ["A", "B", "C", "D"];

export default function McqQuiz({ title, questions, onOpenSource, onSave, saved, timed }) {
  const [answers, setAnswers] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    if (!timed || submitted) return undefined;
    const t = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [timed, submitted]);

  const score = questions.reduce((n, q, i) => n + (answers[i] === q.answer ? 1 : 0), 0);
  const attempted = Object.keys(answers).length;
  const mmss = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;

  return (
    <div className="rounded-2xl border border-indigo-200 dark:border-indigo-900 bg-white dark:bg-slate-900/70 overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 px-4 py-3 bg-indigo-50 dark:bg-indigo-950/40 border-b border-indigo-100 dark:border-indigo-900">
        <p className="font-bold text-indigo-900 dark:text-indigo-200 text-sm">📝 {title}</p>
        <span className="text-[11px] text-indigo-700/70 dark:text-indigo-300/70">{questions.length} questions{timed ? ` · ⏱ ${mmss}` : ""}</span>
        {submitted && (
          <span className={`ml-auto text-sm font-black ${score / questions.length >= 0.6 ? "text-emerald-600" : "text-amber-600"}`}>
            Score {score}/{questions.length}
          </span>
        )}
      </div>
      <ol className="divide-y divide-slate-100 dark:divide-slate-800">
        {questions.map((q, i) => {
          const chosen = answers[i];
          return (
            <li key={i} className="px-4 py-3.5 space-y-2">
              <p className="text-[14px] font-semibold text-slate-800 dark:text-slate-100 leading-snug">
                <span className="text-slate-400 mr-1">{i + 1}.</span>{q.q}
              </p>
              <div className="grid sm:grid-cols-2 gap-1.5" role="radiogroup" aria-label={`Question ${i + 1}`}>
                {q.options.map((o, j) => {
                  const isRight = submitted && j === q.answer;
                  const isWrong = submitted && chosen === j && j !== q.answer;
                  return (
                    <button
                      key={j}
                      type="button"
                      role="radio"
                      aria-checked={chosen === j}
                      disabled={submitted}
                      onClick={() => setAnswers((a) => ({ ...a, [i]: j }))}
                      className={`text-left text-[13px] px-3 py-2 rounded-xl border transition-colors ${
                        isRight ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200"
                        : isWrong ? "border-red-400 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200"
                        : chosen === j ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200"
                        : "border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-300"
                      }`}
                    >
                      <span className="font-bold mr-1.5">{L[j]}.</span>{o}
                      {isRight && <span className="sr-only"> (correct answer)</span>}
                    </button>
                  );
                })}
              </div>
              {submitted && (
                <div className="text-[12.5px] text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 rounded-lg px-3 py-2">
                  <span className="font-semibold">{chosen === q.answer ? "✅ Correct." : chosen === undefined ? `Not attempted — answer: ${L[q.answer]}.` : `❌ Answer: ${L[q.answer]}.`}</span> {q.explanation}
                  {q.sourceRef && (
                    <button type="button" onClick={() => onOpenSource(q.sourceRef)} className="block mt-1 text-[11.5px] font-semibold text-indigo-600 dark:text-indigo-300 hover:underline">
                      📄 {q.sourceRef.label} · page {q.sourceRef.page}
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-t border-slate-100 dark:border-slate-800">
        {!submitted ? (
          <>
            <span className="text-xs text-slate-500">{attempted}/{questions.length} answered</span>
            <button type="button" className={`${btn.primary} ml-auto`} onClick={() => setSubmitted(true)}>Submit &amp; see answers</button>
          </>
        ) : (
          <>
            <button type="button" className={btn.secondary} onClick={() => { setAnswers({}); setSubmitted(false); setElapsed(0); }}>↺ Retry</button>
            {onSave && <button type="button" className={`${btn.secondary} ml-auto`} disabled={saved} onClick={onSave}>{saved ? "✓ Saved" : "💾 Save quiz"}</button>}
          </>
        )}
      </div>
    </div>
  );
}
