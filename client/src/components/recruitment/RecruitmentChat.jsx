import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import api from "../../api/axios";
import { buildChatContext } from "../../utils/recruitmentChat.js";
import { copyText } from "../formulas/shared.jsx";

// "Ask AI" panel for the Jobs Tracker. Every question is sent with a context
// built from the rows on this page (see utils/recruitmentChat.js), and the
// server tells the model to answer from that data only — so answers carry the
// page's own figures and labels, and say so when something isn't tracked.

const md = {
  p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="list-disc pl-5 space-y-1 mb-2">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal pl-5 space-y-1 mb-2">{children}</ol>,
  strong: ({ children }) => <strong className="font-semibold text-slate-900 dark:text-white">{children}</strong>,
  a: ({ children, href }) => <a href={href} target="_blank" rel="noopener noreferrer" className="text-indigo-600 dark:text-indigo-300 underline">{children}</a>,
  h1: ({ children }) => <p className="font-bold mb-1">{children}</p>,
  h2: ({ children }) => <p className="font-bold mb-1">{children}</p>,
  h3: ({ children }) => <p className="font-bold mb-1">{children}</p>,
  table: ({ children }) => (
    <div className="relative overflow-x-auto my-2 rounded-lg border border-slate-200 dark:border-slate-700">
      <table className="w-full text-[12px]">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="px-2 py-1 text-left font-semibold bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">{children}</th>,
  td: ({ children }) => <td className="px-2 py-1 border-b border-slate-100 dark:border-slate-800 align-top">{children}</td>,
  code: ({ children }) => <code className="px-1 rounded bg-slate-100 dark:bg-slate-800 text-[0.9em]">{children}</code>,
};

function suggestions(focusExam) {
  if (focusExam) {
    const n = focusExam.name;
    return [`What is the ${n} syllabus?`, `Am I eligible for ${n}?`, `${n} exam pattern and cut-offs`, `${n} salary and in-hand`];
  }
  return [
    "Which exams pay ₹60,000+ in-hand and am I eligible?",
    "Which recruitments are expected in 2027?",
    "Rajasthan and Andhra Pradesh vacancies for clerk exams",
    "Which exams overlap most with IBPS PO?",
    "What is the SBI PO syllabus?",
  ];
}

function errorText(err) {
  const s = err?.response?.status;
  const detail = err?.response?.data?.detail;
  if (s === 401) return "Sign in to use the AI chat.";
  if (s === 403) return detail || "AI features are turned off by the admin.";
  if (s === 429) return detail || "Too many questions — wait a minute and try again.";
  return detail || "Couldn't get an answer — check your connection and try again.";
}

export default function RecruitmentChat({ open, onClose, rows, dataset, dob, focusExam, messages, setMessages }) {
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [slow, setSlow] = useState(false); // past a few seconds = the server is waiting out a rate limit
  const inputRef = useRef(null);
  const endRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const prev = document.activeElement;
    inputRef.current?.focus();
    // Capture phase + stop: Escape closes only the chat, not the detail
    // drawer that may be open underneath it.
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      prev?.focus?.();
    };
  }, [open, onClose]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, sending]);

  const send = async (text) => {
    const question = (text ?? input).trim();
    if (!question || sending) return;
    setInput("");
    // Recent turns only, with long answers clipped — history counts against
    // the model's per-minute token budget too.
    const history = messages
      .filter((m) => !m.error)
      .slice(-4)
      .map((m) => ({ role: m.role, content: m.role === "assistant" ? m.content.slice(0, 600) : m.content }));
    const { context, focus } = buildChatContext({ rows, dataset, dob, question, history, focusExamId: focusExam?.id || null });
    const focusNames = focus.map((id) => rows.find((r) => r.exam.id === id)?.exam.name).filter(Boolean);
    setMessages((m) => [...m, { role: "user", content: question }]);
    setSending(true);
    setSlow(false);
    const slowTimer = setTimeout(() => setSlow(true), 4000);
    try {
      const { data } = await api.post("/govt-exams/chat", { question, context, history });
      setMessages((m) => [...m, { role: "assistant", content: data.reply, focus: focusNames }]);
    } catch (err) {
      setMessages((m) => [...m, { role: "assistant", content: errorText(err), error: true }]);
    } finally {
      clearTimeout(slowTimer);
      setSending(false);
      setSlow(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex justify-end" role="dialog" aria-modal="true" aria-labelledby="rt-chat-title">
      <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-[1px]" onClick={onClose} aria-hidden="true" />
      <div className="relative w-full sm:w-[440px] h-full flex flex-col bg-white dark:bg-slate-900 sm:border-l border-slate-200 dark:border-slate-700 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-700">
          <div className="min-w-0">
            <h3 id="rt-chat-title" className="text-sm font-bold text-slate-800 dark:text-slate-100">✨ Ask AI about these jobs</h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Answers come only from this tracker's data{focusExam ? <> · focused on <strong>{focusExam.name}</strong></> : ""}.
            </p>
          </div>
          <div className="flex items-center gap-1 flex-shrink-0">
            {messages.length > 0 && (
              <button type="button" onClick={() => setMessages([])} className="text-[11px] font-semibold px-2 py-1 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
                Clear
              </button>
            )}
            <button type="button" onClick={onClose} className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400">
              Close
            </button>
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3" aria-live="polite">
          {messages.length === 0 && (
            <div className="space-y-3 pt-2">
              <p className="text-[13px] text-slate-600 dark:text-slate-300">
                Ask anything about the recruitments here — syllabus, exam pattern, vacancies (including Rajasthan &amp; Andhra Pradesh), salary, eligibility, dates or the 2027 forecast.
              </p>
              <div className="flex flex-col gap-2">
                {suggestions(focusExam).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => send(s)}
                    className="text-left text-[12.5px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, i) =>
            m.role === "user" ? (
              <div key={i} className="flex justify-end">
                <p className="max-w-[85%] text-[13px] px-3 py-2 rounded-2xl rounded-br-md bg-indigo-600 text-white whitespace-pre-wrap">{m.content}</p>
              </div>
            ) : (
              <div key={i} className="flex justify-start">
                <div className={`max-w-[95%] text-[13px] leading-relaxed px-3 py-2 rounded-2xl rounded-bl-md ${m.error ? "bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-200" : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200"}`}>
                  {m.error ? m.content : <ReactMarkdown remarkPlugins={[remarkGfm]} components={md}>{m.content}</ReactMarkdown>}
                  {!m.error && (
                    <div className="flex items-center justify-between gap-2 mt-1.5 pt-1.5 border-t border-slate-200/70 dark:border-slate-700">
                      <span className="text-[10px] text-slate-400">{m.focus?.length ? `From the tracker data · ${m.focus.join(", ")}` : "From the tracker data"}</span>
                      <button type="button" onClick={() => copyText(m.content)} className="text-[10.5px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">Copy</button>
                    </div>
                  )}
                </div>
              </div>
            )
          )}

          {sending && (
            <div className="flex justify-start" role="status">
              <span className="inline-flex gap-1 px-3 py-3 rounded-2xl bg-slate-100 dark:bg-slate-800">
                {[0, 1, 2].map((d) => (
                  <span key={d} className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce" style={{ animationDelay: `${d * 120}ms` }} />
                ))}
                <span className="sr-only">Thinking…</span>
              </span>
              {slow && <span className="self-center ml-2 text-[11px] text-slate-400">Waiting for AI capacity…</span>}
            </div>
          )}
          <div ref={endRef} />
        </div>

        {/* Input */}
        <form
          className="border-t border-slate-200 dark:border-slate-700 p-3 space-y-1.5"
          onSubmit={(e) => { e.preventDefault(); send(); }}
        >
          <div className="flex items-end gap-2">
            <label className="flex-1">
              <span className="sr-only">Your question</span>
              <textarea
                ref={inputRef}
                rows={2}
                value={input}
                maxLength={600}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
                placeholder="e.g. RBI Grade B eligibility, LIC AAO syllabus, SBI Clerk RJ vacancies…"
                className="w-full resize-none text-[13px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:ring-2 focus:ring-indigo-400 focus:outline-none"
              />
            </label>
            <button
              type="submit"
              disabled={!input.trim() || sending}
              className="flex-shrink-0 text-xs font-bold px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              Ask
            </button>
          </div>
          <p className="text-[10.5px] text-slate-400">AI can make mistakes — check figures against the table and the official notification. Enter to send · Shift+Enter for a new line.</p>
        </form>
      </div>
    </div>
  );
}
