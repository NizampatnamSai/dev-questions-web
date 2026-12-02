import { useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import toast from "react-hot-toast";
import { copyText } from "../formulas/shared.jsx";
import { ga } from "./gaApi";
import { CATEGORIES, EXAMS, PRIORITIES, RATED_EXAMS, apiError, examName, groupLibrary, monthLabel } from "./gaModel";
import McqQuiz from "./McqQuiz";
import { Chip, EmptyState, Spinner, btn, inputCls } from "./ui";

// Context-aware assistant over the user's uploaded current-affairs PDFs.
// The server retrieves the most relevant page-tagged excerpts for the chosen
// context (never the whole PDF), and the model cites them as [S1], [S2]…;
// each citation renders as a chip that opens the PDF at that page.

const CONTEXTS = [
  { id: "pdf", label: "Current PDF" },
  { id: "week", label: "A week" },
  { id: "month", label: "Entire month" },
  { id: "range", label: "Date range" },
  { id: "pdfs", label: "Selected PDFs / compare" },
  { id: "all", label: "All uploaded PDFs" },
  { id: "highlights", label: "Only my highlights" },
];

const PROMPTS = [
  "Summarise this in simple English",
  "Give me a one-page revision summary",
  "Extract all banking and economy updates",
  "What are the most important current affairs for my exam?",
  "Important banking and financial awareness topics",
  "Extract important appointments",
  "List important government schemes",
  "Important national and international news",
  "What are the important RBI updates?",
  "What should I focus on for upcoming banking exams?",
];

const md = {
  p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="list-disc pl-5 space-y-1 mb-2">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal pl-5 space-y-1 mb-2">{children}</ol>,
  strong: ({ children }) => <strong className="font-semibold text-slate-900 dark:text-white">{children}</strong>,
  h1: ({ children }) => <p className="font-bold text-[15px] mt-3 mb-1.5 first:mt-0">{children}</p>,
  h2: ({ children }) => <p className="font-bold text-[15px] mt-3 mb-1.5 first:mt-0">{children}</p>,
  h3: ({ children }) => <p className="font-bold mt-3 mb-1 first:mt-0">{children}</p>,
  table: ({ children }) => (
    <div className="overflow-x-auto my-2 rounded-lg border border-slate-200 dark:border-slate-700">
      <table className="w-full text-[12.5px]">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="px-2 py-1.5 text-left font-semibold bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">{children}</th>,
  td: ({ children }) => <td className="px-2 py-1.5 border-b border-slate-100 dark:border-slate-800 align-top">{children}</td>,
  code: ({ children }) => <code className="px-1 rounded bg-slate-100 dark:bg-slate-800 text-[0.9em]">{children}</code>,
};

const withCitationLinks = (text) => text.replace(/\[(S\d+)\]/g, "[$1](#ga-src-$1)");

function Answer({ m, onOpenSource }) {
  const byId = useMemo(() => Object.fromEntries((m.sources || []).map((s) => [s.id, s])), [m.sources]);
  const components = useMemo(() => ({
    ...md,
    a: ({ href, children }) => {
      if (href?.startsWith("#ga-src-")) {
        const s = byId[href.slice(8)];
        if (!s) return <span className="text-[10px] text-slate-400">[{children}]</span>;
        return (
          <button type="button" onClick={() => onOpenSource(s)} title={`${s.label} · page ${s.page}`}
            className="inline-flex items-center align-baseline mx-0.5 px-1.5 rounded-md text-[10.5px] font-bold bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-200 hover:bg-indigo-200">
            {children}·p{s.page}
          </button>
        );
      }
      return <a href={href} target="_blank" rel="noopener noreferrer" className="text-indigo-600 dark:text-indigo-300 underline">{children}</a>;
    },
  }), [byId, onOpenSource]);
  return <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{withCitationLinks(m.content)}</ReactMarkdown>;
}

function SourceList({ sources, onOpenSource }) {
  if (!sources?.length) return null;
  return (
    <details className="mt-2 text-[11.5px]">
      <summary className="cursor-pointer font-semibold text-slate-500">Sources ({sources.length})</summary>
      <ul className="mt-1 space-y-0.5">
        {sources.map((s) => (
          <li key={s.id}>
            {s.deleted ? (
              <span className="text-slate-400">[{s.id}] {s.label} · page {s.page} — PDF deleted</span>
            ) : (
              <button type="button" onClick={() => onOpenSource(s)} className="text-left text-indigo-600 dark:text-indigo-300 hover:underline">
                [{s.id}] {s.label} · page {s.page}{s.kind === "highlight" ? " · your highlight" : ""}
              </button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

function errorText(err) {
  const s = err?.response?.status;
  if (s === 403) return err.response.data?.detail || "AI features are turned off by the admin.";
  return apiError(err, "Couldn't get an answer — try again.");
}

export default function AiAssistant({ preset, onPresetUsed, onOpen, messages, setMessages }) {
  const [pdfs, setPdfs] = useState(null);
  const [ctx, setCtx] = useState({ kind: "all", pdfId: "", pdfLabel: "", weekKey: "", monthKey: "", start: "", end: "", pdfIds: [], category: "", topic: "", priority: "" });
  const [exam, setExam] = useState(() => localStorage.getItem("ga.exam") || "ibps-po");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [mcqBusy, setMcqBusy] = useState(null); // progress text
  const [mcqCount, setMcqCount] = useState(10);
  const [mcqTopic, setMcqTopic] = useState("");
  const [view, setView] = useState("chat"); // chat | saved
  const [saved, setSaved] = useState(null);
  const endRef = useRef(null);
  const presetDone = useRef(null);

  useEffect(() => { localStorage.setItem("ga.exam", exam); }, [exam]);

  useEffect(() => {
    ga.list({ limit: 200, sort: "latest" }).then((d) => setPdfs(d.items)).catch(() => setPdfs([]));
  }, []);

  const months = useMemo(() => groupLibrary(pdfs || []), [pdfs]);
  const weeks = useMemo(() => months.flatMap((g) => g.weeks.map((w) => ({ ...w, monthLabel: monthLabel(g.year, g.month) }))), [months]);

  // Context handed over from the library/reader ("Ask AI about this PDF/month/week").
  useEffect(() => {
    if (!preset || presetDone.current === preset) return;
    presetDone.current = preset;
    const s = preset.scope;
    if (s.kind === "pdf") setCtx((c) => ({ ...c, kind: "pdf", pdfId: s.pdfId, pdfLabel: s.label || "" }));
    else if (s.kind === "month") setCtx((c) => ({ ...c, kind: "month", monthKey: `${s.year}-${String(s.month).padStart(2, "0")}` }));
    else if (s.kind === "pdfs") setCtx((c) => ({ ...c, kind: "pdfs", pdfIds: s.pdfIds }));
    setView("chat");
    if (preset.question) send(preset.question, buildScope({ ...ctx, ...presetCtx(s) }));
    // Used once — otherwise coming back to this tab would ask it again.
    onPresetUsed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset]);

  const presetCtx = (s) => (s.kind === "pdf" ? { kind: "pdf", pdfId: s.pdfId, pdfLabel: s.label || "" } : s.kind === "month" ? { kind: "month", monthKey: `${s.year}-${String(s.month).padStart(2, "0")}` } : s.kind === "pdfs" ? { kind: "pdfs", pdfIds: s.pdfIds } : {});

  function buildScope(c = ctx) {
    switch (c.kind) {
      case "pdf": {
        const p = pdfs?.find((x) => x.id === c.pdfId);
        return c.pdfId ? { scope: { kind: "pdf", pdfId: c.pdfId }, label: p?.title || c.pdfLabel || "This PDF" } : null;
      }
      case "week": {
        const w = weeks.find((x) => x.key === c.weekKey);
        return w ? { scope: { kind: "pdfs", pdfIds: w.items.map((p) => p.id) }, label: `${w.label}, ${w.monthLabel}` } : null;
      }
      case "month": {
        if (!c.monthKey) return null;
        const [y, m] = c.monthKey.split("-").map(Number);
        return { scope: { kind: "month", year: y, month: m }, label: monthLabel(y, m) };
      }
      case "range":
        return c.start && c.end ? { scope: { kind: "range", start: c.start, end: c.end }, label: `${c.start} → ${c.end}` } : null;
      case "pdfs":
        return c.pdfIds.length ? { scope: { kind: "pdfs", pdfIds: c.pdfIds }, label: c.pdfIds.length === 2 ? "Comparing 2 PDFs" : `${c.pdfIds.length} selected PDFs` } : null;
      case "highlights":
        return { scope: { kind: "highlights", category: c.category || undefined }, label: c.category ? `My ${c.category} highlights` : "My highlights" };
      default:
        return { scope: { kind: "all" }, label: "All uploaded PDFs" };
    }
  }

  // Category and priority narrow any context (highlights have their own filter).
  function narrowed(sc) {
    if (!sc || sc.scope.kind === "highlights") return sc;
    const extra = { category: ctx.topic || undefined, priority: ctx.priority || undefined };
    const tags = [ctx.topic, ctx.priority && `${PRIORITIES[ctx.priority].label} only`].filter(Boolean);
    return { scope: { ...sc.scope, ...extra }, label: [sc.label, ...tags].join(" · ") };
  }
  const current = narrowed(buildScope());

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, busy, mcqBusy]);

  async function send(text, scopeOverride) {
    const question = (text ?? input).trim();
    const sc = scopeOverride || current;
    if (!question || busy) return;
    if (!sc) { toast.error("Finish choosing the context first."); return; }
    setInput("");
    const history = messages.filter((m) => !m.error && m.kind !== "mcq").slice(-4).map((m) => ({ role: m.role, content: m.role === "assistant" ? m.content.slice(0, 800) : m.content }));
    setMessages((ms) => [...ms, { role: "user", content: question, scopeLabel: sc.label, exam }]);
    setBusy(true);
    try {
      const d = await ga.ask({ question, scope: sc.scope, exam, history });
      setMessages((ms) => [...ms, { role: "assistant", content: d.reply, sources: d.sources, question, scopeLabel: sc.label, exam, empty: d.empty, coverage: d.coverage, unsupported: d.unsupported }]);
    } catch (err) {
      setMessages((ms) => [...ms, { role: "assistant", content: errorText(err), error: true }]);
    } finally {
      setBusy(false);
    }
  }

  async function makeMcqs({ fromMessage } = {}) {
    const sc = current;
    if (!fromMessage && !sc) { toast.error("Finish choosing the context first."); return; }
    const count = fromMessage ? 5 : mcqCount;
    const batches = Math.ceil(count / 10);
    const per = Math.ceil(count / batches);
    const all = [];
    try {
      // The model sometimes returns a question or two short, so allow top-up
      // calls rather than labelling 17 questions a 20-question test.
      for (let b = 0; b < batches + 2 && all.length < count; b++) {
        setMcqBusy(count > 10 ? `Writing questions… ${all.length} of ${count} ready` : "Writing questions…");
        const want = Math.max(3, Math.min(per, count - all.length));
        const body = fromMessage
          ? { exam, count: want, avoid: all.map((q) => q.q), fromText: fromMessage.content, fromSources: fromMessage.sources || [] }
          : { exam, count: want, scope: sc.scope, topic: mcqTopic.trim(), part: b % batches, parts: batches, avoid: all.map((q) => q.q) };
        const d = await ga.mcq(body);
        const known = new Set(all.map((q) => q.q.toLowerCase()));
        all.push(...d.questions.filter((q) => !known.has(q.q.toLowerCase())));
        all.length = Math.min(all.length, count);
      }
      const title = fromMessage ? `MCQs from: ${fromMessage.question?.slice(0, 60) || "AI answer"}` : `${count === 20 ? `${all.length}-question mock test` : `${all.length} MCQs`} · ${sc.label}${mcqTopic ? ` · ${mcqTopic}` : ""}`;
      setMessages((ms) => [...ms, { role: "assistant", kind: "mcq", title, questions: all, exam, scopeLabel: fromMessage?.scopeLabel || sc.label, timed: count >= 20 }]);
    } catch (err) {
      if (all.length) setMessages((ms) => [...ms, { role: "assistant", kind: "mcq", title: `${all.length} MCQs (partial)`, questions: all, exam, scopeLabel: sc?.label }]);
      setMessages((ms) => [...ms, { role: "assistant", content: errorText(err), error: true }]);
    } finally {
      setMcqBusy(null);
    }
  }

  const saveMessage = async (m, i) => {
    try {
      await ga.save(m.kind === "mcq"
        ? { kind: "mcq", question: m.title, answer: m.title, mcqs: m.questions, exam: m.exam, scopeLabel: m.scopeLabel || "", sources: [] }
        : { kind: "answer", question: m.question || "", answer: m.content, sources: m.sources || [], exam: m.exam, scopeLabel: m.scopeLabel || "" });
      setMessages((ms) => ms.map((x, j) => (j === i ? { ...x, saved: true } : x)));
      setSaved(null);
      toast.success("Saved to your AI notes");
    } catch (err) { toast.error(apiError(err)); }
  };

  useEffect(() => {
    if (view !== "saved" || saved) return;
    ga.saved({ limit: 50 }).then((d) => setSaved(d.items)).catch((err) => { setSaved([]); toast.error(apiError(err)); });
  }, [view, saved]);

  const openSource = (s) => onOpen({ id: s.pdfId }, s.page);

  const set = (k, v) => setCtx((c) => ({ ...c, [k]: v }));
  const noPdfs = pdfs && pdfs.length === 0;

  return (
    <div className="grid lg:grid-cols-[320px_1fr] gap-4 items-start">
      {/* Context & exam */}
      <aside className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-4 lg:sticky lg:top-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-1.5">Answer from</p>
          <select aria-label="Context" className={inputCls} value={ctx.kind} onChange={(e) => set("kind", e.target.value)}>
            {CONTEXTS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </div>

        {ctx.kind === "pdf" && (
          <select aria-label="PDF" className={inputCls} value={ctx.pdfId} onChange={(e) => set("pdfId", e.target.value)}>
            <option value="">Choose a PDF…</option>
            {(pdfs || []).map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        )}
        {ctx.kind === "week" && (
          <select aria-label="Week" className={inputCls} value={ctx.weekKey} onChange={(e) => set("weekKey", e.target.value)}>
            <option value="">Choose a week…</option>
            {weeks.map((w) => <option key={w.key} value={w.key}>{w.monthLabel} — {w.label}{w.items.length > 1 ? ` (${w.items.length} PDFs)` : ""}</option>)}
          </select>
        )}
        {ctx.kind === "month" && (
          <select aria-label="Month" className={inputCls} value={ctx.monthKey} onChange={(e) => set("monthKey", e.target.value)}>
            <option value="">Choose a month…</option>
            {months.map((g) => <option key={g.key} value={g.key}>{monthLabel(g.year, g.month)} ({g.all.length} PDFs)</option>)}
          </select>
        )}
        {ctx.kind === "range" && (
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[11px] text-slate-500">From<input type="date" className={inputCls} value={ctx.start} onChange={(e) => set("start", e.target.value)} /></label>
            <label className="text-[11px] text-slate-500">To<input type="date" className={inputCls} value={ctx.end} min={ctx.start || undefined} onChange={(e) => set("end", e.target.value)} /></label>
          </div>
        )}
        {ctx.kind === "pdfs" && (
          <div className="max-h-56 overflow-y-auto space-y-1 rounded-xl border border-slate-100 dark:border-slate-800 p-2">
            {(pdfs || []).map((p) => (
              <label key={p.id} className="flex items-start gap-2 text-[12.5px] text-slate-700 dark:text-slate-200 cursor-pointer">
                <input type="checkbox" className="mt-0.5 rounded text-amber-600" checked={ctx.pdfIds.includes(p.id)} disabled={!ctx.pdfIds.includes(p.id) && ctx.pdfIds.length >= 12}
                  onChange={(e) => set("pdfIds", e.target.checked ? [...ctx.pdfIds, p.id] : ctx.pdfIds.filter((x) => x !== p.id))} />
                <span>{p.title}</span>
              </label>
            ))}
            <p className="text-[10.5px] text-slate-400">Pick two monthly PDFs to compare them (max 12).</p>
          </div>
        )}
        {ctx.kind === "highlights" && (
          <select aria-label="Highlight category" className={inputCls} value={ctx.category} onChange={(e) => set("category", e.target.value)}>
            <option value="">All my highlights</option>
            {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        )}

        {ctx.kind !== "highlights" && (
          <div className="grid grid-cols-1 gap-2">
            <select aria-label="Only this category" className={inputCls} value={ctx.topic} onChange={(e) => set("topic", e.target.value)}>
              <option value="">Any category</option>
              {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
            </select>
            <select aria-label="Only this priority" className={inputCls} value={ctx.priority} disabled={!RATED_EXAMS.includes(exam)} onChange={(e) => set("priority", e.target.value)}>
              <option value="">Any priority</option>
              {Object.entries(PRIORITIES).map(([k, v]) => <option key={k} value={k}>{v.dot} {v.label} for {examName(exam)}</option>)}
            </select>
          </div>
        )}

        <div>
          <p className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-1.5">Target exam</p>
          <select aria-label="Target exam" className={inputCls} value={exam} onChange={(e) => setExam(e.target.value)}>
            {EXAMS.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
          <p className="text-[10.5px] text-slate-400 mt-1.5 leading-snug">Answers rank topics as Must Read / Important / Additional Knowledge by syllabus relevance — preparation priorities, not predictions of actual exam questions.</p>
        </div>

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Practice questions</p>
          <div className="flex gap-1.5">
            {[5, 10, 20].map((n) => <Chip key={n} active={mcqCount === n} onClick={() => setMcqCount(n)}>{n === 20 ? "20 · Mock" : `${n} MCQs`}</Chip>)}
          </div>
          <input className={inputCls} value={mcqTopic} onChange={(e) => setMcqTopic(e.target.value)} maxLength={300} placeholder="Topic (optional) — e.g. appointments" aria-label="MCQ topic" />
          <button type="button" className={`${btn.primary} w-full`} disabled={!!mcqBusy || busy || noPdfs} onClick={() => makeMcqs()}>
            {mcqBusy ? <><Spinner /> Generating…</> : mcqCount === 20 ? "Create 20-question mock test" : `Generate ${mcqCount} MCQs`}
          </button>
        </div>
      </aside>

      {/* Conversation */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 flex flex-col min-h-[560px]">
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-slate-100 dark:border-slate-800">
          <div role="tablist" className="flex gap-1">
            <button role="tab" aria-selected={view === "chat"} type="button" onClick={() => setView("chat")} className={`text-xs font-bold px-3 py-1.5 rounded-lg ${view === "chat" ? "bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100" : "text-slate-500"}`}>✨ Chat</button>
            <button role="tab" aria-selected={view === "saved"} type="button" onClick={() => setView("saved")} className={`text-xs font-bold px-3 py-1.5 rounded-lg ${view === "saved" ? "bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100" : "text-slate-500"}`}>💾 Saved</button>
          </div>
          {view === "chat" && <span className="text-[11px] text-slate-400 truncate">Context: <strong className="text-slate-600 dark:text-slate-300">{current?.label || "—"}</strong> · {examName(exam)}</span>}
          {view === "chat" && messages.length > 0 && <button type="button" className={`${btn.ghost} ml-auto`} onClick={() => setMessages([])}>Clear</button>}
        </div>

        {view === "saved" ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {saved === null ? <div className="flex justify-center py-10"><Spinner className="w-6 h-6 text-slate-400" /></div> : saved.length === 0 ? (
              <EmptyState icon="💾" title="Nothing saved yet">Use “Save” under any AI answer or quiz to keep it here.</EmptyState>
            ) : saved.map((s) => (
              <details key={s.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 group">
                <summary className="cursor-pointer list-none flex items-start gap-2">
                  <span aria-hidden="true">{s.kind === "mcq" ? "📝" : "💬"}</span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-[13.5px] font-semibold text-slate-800 dark:text-slate-100">{s.question || "AI answer"}</span>
                    <span className="block text-[11px] text-slate-400">{s.scopeLabel} · {examName(s.exam)} · {new Date(s.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</span>
                  </span>
                  <button type="button" className={`${btn.ghost} text-red-600`} onClick={async (e) => { e.preventDefault(); try { await ga.removeSaved(s.id); setSaved((xs) => xs.filter((x) => x.id !== s.id)); } catch (err) { toast.error(apiError(err)); } }}>Delete</button>
                </summary>
                <div className="mt-3 text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-200">
                  {s.kind === "mcq" ? (
                    <McqQuiz title={s.question} questions={s.mcqs} onOpenSource={openSource} />
                  ) : (
                    <>
                      <Answer m={{ content: s.answer, sources: s.sources }} onOpenSource={openSource} />
                      <SourceList sources={s.sources} onOpenSource={openSource} />
                      <button type="button" className={`${btn.ghost} mt-2`} onClick={() => copyText(s.answer)}>📋 Copy</button>
                    </>
                  )}
                </div>
              </details>
            ))}
          </div>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4" aria-live="polite">
              {messages.length === 0 && (
                noPdfs ? (
                  <EmptyState icon="📚" title="Upload a PDF first">The assistant answers only from your uploaded current-affairs PDFs.</EmptyState>
                ) : (
                  <div className="space-y-3">
                    <p className="text-[13.5px] text-slate-600 dark:text-slate-300 leading-relaxed">
                      Ask anything about your uploaded current affairs. Answers come from your PDFs and cite the page they came from — tap a citation to open it.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {PROMPTS.map((p) => (
                        <button key={p} type="button" onClick={() => send(p)} disabled={busy || !current}
                          className="text-left text-[12.5px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 disabled:opacity-50">
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                )
              )}

              {messages.map((m, i) =>
                m.role === "user" ? (
                  <div key={i} className="flex flex-col items-end gap-0.5">
                    <p className="max-w-[85%] text-[13.5px] px-3.5 py-2 rounded-2xl rounded-br-md bg-indigo-600 text-white whitespace-pre-wrap">{m.content}</p>
                    <span className="text-[10px] text-slate-400">{m.scopeLabel} · {examName(m.exam)}</span>
                  </div>
                ) : m.kind === "mcq" ? (
                  <McqQuiz key={i} title={m.title} questions={m.questions} timed={m.timed} onOpenSource={openSource} saved={m.saved} onSave={() => saveMessage(m, i)} />
                ) : (
                  <div key={i} className={`max-w-full text-[13.5px] leading-relaxed px-4 py-3 rounded-2xl rounded-bl-md ${m.error ? "bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-200" : "bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-200 border border-slate-100 dark:border-slate-800"}`}>
                    {m.error ? m.content : <Answer m={m} onOpenSource={openSource} />}
                    {!m.error && !m.empty && (
                      <>
                        <SourceList sources={m.sources} onOpenSource={openSource} />
                        {m.unsupported?.length > 0 && (
                          <div className="mt-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 px-3 py-2 text-[12px]">
                            <strong>⚠️ Check these against the PDF</strong> — not found in the source cited for that line:
                            <ul className="list-disc pl-5">{m.unsupported.map((u) => <li key={u}>{u}</li>)}</ul>
                          </div>
                        )}
                        {m.coverage && m.coverage.used < m.coverage.total && (
                          <p className="text-[11px] text-slate-400 mt-1">Based on {m.coverage.used} of {m.coverage.total} sections in this context — narrow the context or ask about a topic for fuller coverage.</p>
                        )}
                        <div className="flex flex-wrap gap-1 mt-2 pt-2 border-t border-slate-200/70 dark:border-slate-700">
                          <button type="button" className={btn.ghost} onClick={() => copyText(m.content)}>📋 Copy</button>
                          <button type="button" className={btn.ghost} disabled={m.saved} onClick={() => saveMessage(m, i)}>{m.saved ? "✓ Saved" : "💾 Save"}</button>
                          <button type="button" className={btn.ghost} disabled={!!mcqBusy} onClick={() => makeMcqs({ fromMessage: m })}>📝 MCQs from this</button>
                        </div>
                      </>
                    )}
                  </div>
                )
              )}

              {(busy || mcqBusy) && (
                <div className="flex items-center gap-2 text-[12px] text-slate-500" role="status">
                  <Spinner className="w-4 h-4 text-indigo-500" /> {mcqBusy || "Reading your PDFs…"}
                </div>
              )}
              <div ref={endRef} />
            </div>

            <form className="border-t border-slate-100 dark:border-slate-800 p-3" onSubmit={(e) => { e.preventDefault(); send(); }}>
              <div className="flex items-end gap-2">
                <label className="flex-1">
                  <span className="sr-only">Ask about your current affairs</span>
                  <textarea
                    rows={2}
                    value={input}
                    maxLength={1500}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
                    placeholder={current ? `Ask about ${current.label}…` : "Choose a context on the left first"}
                    className={`${inputCls} resize-none`}
                  />
                </label>
                <button type="submit" className={btn.primary} disabled={busy || !input.trim() || !current}>Ask</button>
              </div>
              <p className="text-[10.5px] text-slate-400 mt-1">Facts are taken from your PDFs and cited; anything extra is labelled “Background (not from your PDFs)”. Double-check critical figures in the PDF.</p>
            </form>
          </>
        )}
      </section>
    </div>
  );
}

