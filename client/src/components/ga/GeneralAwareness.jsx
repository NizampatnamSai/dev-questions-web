import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import toast from "react-hot-toast";
import { useAuth } from "../../context/AuthContext";
import { ga } from "./gaApi";
import { COLORS, apiError, periodText, sourceLabel } from "./gaModel";
import Library from "./Library";
import UploadDialog from "./UploadDialog";
import RecordsView from "./RecordsView";
import RevisionView from "./RevisionView";
import HighlightsView from "./HighlightsView";
import BookmarksView from "./BookmarksView";
import AiAssistant from "./AiAssistant";
import SearchResults from "./SearchResults";
import { EmptyState, StatusPill, TypeBadge, btn, inputCls, useDebounced } from "./ui";

// pdf.js is ~1 MB — only load it when a PDF is actually opened.
const PdfReader = lazy(() => import("./PdfReader"));

// General Awareness — upload, organise, read, highlight and revise current
// affairs PDFs, with an AI assistant grounded in those PDFs.
//
// Exam-agnostic: `examLabel` only changes the copy, so the same module can be
// mounted on the SBI PO / RBI Grade B pages later. Uploads, highlights and
// bookmarks belong to the signed-in user and are shared across those pages.

const TABS = [
  { id: "overview", label: "Overview", icon: "🏠" },
  { id: "library", label: "Current Affairs Library", short: "Library", icon: "📚" },
  { id: "topics", label: "Topics", icon: "🧩" },
  { id: "highlights", label: "My Highlights", short: "Highlights", icon: "🖍" },
  { id: "bookmarks", label: "Bookmarks", icon: "🔖" },
  { id: "revision", label: "Revision", icon: "🔁" },
  { id: "ai", label: "AI Assistant", short: "Ask AI", icon: "✨" },
];

function StatCard({ icon, label, value, sub, tone, onClick }) {
  return (
    <button type="button" onClick={onClick} className="text-left rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 hover:border-amber-300 dark:hover:border-amber-700 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-wide text-slate-400">{label}</span>
        <span className={`w-8 h-8 rounded-xl flex items-center justify-center text-base ${tone}`} aria-hidden="true">{icon}</span>
      </div>
      <p className="text-2xl sm:text-3xl font-black text-slate-800 dark:text-slate-100 mt-1 tabular-nums">{value ?? <span className="inline-block w-10 h-7 rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />}</p>
      {sub && <p className="text-[11px] text-slate-400 mt-0.5">{sub}</p>}
    </button>
  );
}

export default function GeneralAwareness({ examLabel = "IBPS PO" }) {
  const { user } = useAuth();
  const [tab, setTab] = useState("overview");
  const [stats, setStats] = useState(null);
  const [statsKey, setStatsKey] = useState(0);
  const [dataKey, setDataKey] = useState(0);
  const [recent, setRecent] = useState(null);
  const [recentHl, setRecentHl] = useState(null);
  const [years, setYears] = useState([]);
  const [dialog, setDialog] = useState(null); // { mode, pdf, preset }
  const [reader, setReader] = useState(null); // { pdf, page }
  const [topicPreset, setTopicPreset] = useState(null);
  const [aiPreset, setAiPreset] = useState(null);
  const [aiMessages, setAiMessages] = useState([]);
  const [globalQ, setGlobalQ] = useState("");
  const searchRef = useRef(null);
  const dq = useDebounced(globalQ.trim(), 400);

  const bumpStats = useCallback(() => setStatsKey((k) => k + 1), []);
  const bumpAll = useCallback(() => { setStatsKey((k) => k + 1); setDataKey((k) => k + 1); }, []);

  useEffect(() => {
    if (user?.isGuest) return;
    ga.stats().then(setStats).catch(() => {});
  }, [statsKey, user?.isGuest]);

  useEffect(() => {
    if (user?.isGuest || (tab !== "overview" && years.length)) return;
    ga.list({ limit: 5, sort: "latest" }).then((d) => { setRecent(d.items); setYears(d.years || []); }).catch(() => setRecent([]));
    ga.highlights({ limit: 3 }).then((d) => setRecentHl(d.items)).catch(() => setRecentHl([]));
  }, [tab, statsKey, dataKey, user?.isGuest]);

  // Poll stats while something is still being extracted.
  useEffect(() => {
    if (!stats?.processing) return undefined;
    const t = setTimeout(bumpStats, 5000);
    return () => clearTimeout(t);
  }, [stats, bumpStats]);

  const openPdf = useCallback(async (pdfLike, page = 1) => {
    let pdf = pdfLike;
    if (!pdf.fileSize) {
      try { pdf = await ga.get(pdfLike.id); }
      catch (err) { toast.error(err?.response?.status === 404 ? "That PDF has been deleted." : apiError(err)); return; }
    }
    setReader({ pdf, page: Math.max(1, page || 1) });
  }, []);

  const askAi = useCallback((scope, question) => {
    setReader(null);
    setGlobalQ("");
    setAiPreset({ scope, question, at: Date.now() });
    setTab("ai");
  }, []);

  const clearPreset = useCallback(() => setAiPreset(null), []);

  const openUpload = (preset) => setDialog({ mode: "upload", preset });

  if (user?.isGuest) {
    return (
      <EmptyState icon="🔒" title="Sign in to use General Awareness">
        Upload your current-affairs PDFs, highlight them and ask AI about them — everything is saved to your account, so you need to be signed in.
      </EmptyState>
    );
  }

  const searching = dq.length >= 2;

  return (
    <div className="space-y-5">
      {/* Header + global search */}
      <div className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-gradient-to-br from-white to-amber-50/60 dark:from-slate-900 dark:to-amber-950/20 p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-start gap-3">
          <div className="flex-1 min-w-[200px]">
            <h2 className="text-lg sm:text-xl font-black text-slate-800 dark:text-slate-100">📰 General Awareness</h2>
            <p className="text-[13px] text-slate-500 dark:text-slate-400">Your weekly & monthly current affairs for {examLabel} — organised, searchable, highlighted and AI-ready.</p>
          </div>
          <button type="button" className={btn.primary} onClick={() => openUpload()}>⬆️ Upload PDF</button>
        </div>
        <label className="relative block">
          <span className="sr-only">Search all current affairs</span>
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true">🔍</span>
          <input
            ref={searchRef}
            type="search"
            className={`${inputCls} pl-9 py-2.5`}
            value={globalQ}
            onChange={(e) => setGlobalQ(e.target.value)}
            placeholder="Search everything — PDF titles, sources, months, text inside PDFs, highlights, notes…"
          />
        </label>
      </div>

      {/* Sub-tabs */}
      <div className="flex gap-1 overflow-x-auto scrollbar-thin -mx-1 px-1" role="tablist" aria-label="General Awareness sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={tab === t.id && !searching}
            onClick={() => { if (t.id === "topics") setTopicPreset(null); setTab(t.id); setGlobalQ(""); }}
            className={`flex-shrink-0 whitespace-nowrap px-3.5 py-2 rounded-xl text-[13px] font-bold transition-colors ${
              tab === t.id && !searching ? "bg-slate-800 text-white dark:bg-slate-100 dark:text-slate-900" : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            <span aria-hidden="true">{t.icon}</span> <span className="sm:hidden">{t.short || t.label}</span><span className="hidden sm:inline">{t.label}</span>
            {t.id === "highlights" && stats?.highlights ? <span className="ml-1 text-[10px] opacity-70">{stats.highlights}</span> : null}
          </button>
        ))}
      </div>

      {searching ? (
        <SearchResults q={dq} onOpen={openPdf} onClose={() => setGlobalQ("")} />
      ) : (
        <>
          {tab === "overview" && (
            <div className="space-y-5">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <StatCard icon="🗓️" label="Monthly PDFs" value={stats?.monthly} tone="bg-amber-100 dark:bg-amber-900/40" onClick={() => setTab("library")} />
                <StatCard icon="📅" label="Weekly PDFs" value={stats?.weekly} tone="bg-sky-100 dark:bg-sky-900/40" onClick={() => setTab("library")} />
                <StatCard icon="🧩" label="CA Topics" value={stats?.topics} sub="news items detected in your PDFs" tone="bg-violet-100 dark:bg-violet-900/40" onClick={() => { setTopicPreset(null); setTab("topics"); }} />
                <StatCard icon="🖍" label="Highlights" value={stats?.highlights} sub={stats ? `${stats.bookmarks} bookmarks · ${stats.images} images` : null} tone="bg-yellow-100 dark:bg-yellow-900/40" onClick={() => setTab("highlights")} />
              </div>
              {stats?.processing > 0 && (
                <p className="text-[12.5px] text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/30 rounded-xl px-3 py-2" role="status">
                  ⏳ Processing (text, OCR and categories) {stats.processing} PDF{stats.processing > 1 ? "s" : ""}… You can already open and read them.
                </p>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { icon: "⬆️", label: "Upload Current Affairs PDF", onClick: () => openUpload() },
                  { icon: "🖍", label: "View Highlights", onClick: () => setTab("highlights") },
                  { icon: "✨", label: "Ask AI", onClick: () => setTab("ai") },
                  { icon: "🔍", label: "Search Current Affairs", onClick: () => { searchRef.current?.focus(); searchRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }); } },
                ].map((a) => (
                  <button key={a.label} type="button" onClick={a.onClick} className="flex items-center gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 px-3 py-3 text-left text-[13px] font-semibold text-slate-700 dark:text-slate-200 hover:border-amber-300 hover:bg-amber-50/50 dark:hover:bg-amber-950/20">
                    <span className="text-lg" aria-hidden="true">{a.icon}</span>{a.label}
                  </button>
                ))}
              </div>

              <div className="grid lg:grid-cols-2 gap-4">
                <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4">
                  <div className="flex items-center mb-2">
                    <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200">Latest PDFs</h3>
                    <button type="button" className={`${btn.ghost} ml-auto`} onClick={() => setTab("library")}>Open library →</button>
                  </div>
                  {recent === null ? <div className="h-24 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse" /> : recent.length === 0 ? (
                    <p className="text-[13px] text-slate-500 py-6 text-center">No PDFs yet — upload your first weekly or monthly compilation.</p>
                  ) : (
                    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                      {recent.map((p) => (
                        <li key={p.id}>
                          <button type="button" onClick={() => openPdf(p)} className="w-full text-left py-2.5 flex items-center gap-2">
                            <span className="flex-1 min-w-0">
                              <span className="flex items-center gap-1.5"><TypeBadge type={p.type} /><span className="text-[11px] font-bold text-slate-500">{sourceLabel(p)}</span><StatusPill pdf={p} /></span>
                              <span className="block text-[13px] font-semibold text-slate-800 dark:text-slate-100 truncate mt-0.5">{p.title}</span>
                              <span className="block text-[11px] text-slate-400">{periodText(p)}</span>
                            </span>
                            <span className="text-slate-300" aria-hidden="true">›</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4">
                  <div className="flex items-center mb-2">
                    <h3 className="text-sm font-bold text-slate-700 dark:text-slate-200">Recent highlights</h3>
                    <button type="button" className={`${btn.ghost} ml-auto`} onClick={() => setTab("highlights")}>All highlights →</button>
                  </div>
                  {recentHl === null ? <div className="h-24 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse" /> : recentHl.length === 0 ? (
                    <p className="text-[13px] text-slate-500 py-6 text-center">Select text while reading a PDF to highlight it.</p>
                  ) : (
                    <ul className="space-y-2">
                      {recentHl.map((h) => (
                        <li key={h.id}>
                          <button type="button" onClick={() => openPdf({ id: h.pdfId }, h.page)} className={`w-full text-left rounded-xl border-l-4 ${COLORS[h.color]?.bar} bg-slate-50 dark:bg-slate-800/50 px-3 py-2`}>
                            <span className="block text-[12.5px] text-slate-700 dark:text-slate-200 line-clamp-2">{h.text}</span>
                            <span className="block text-[11px] text-slate-400 mt-0.5">{h.category} · {h.periodLabel} · p.{h.page}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </div>
          )}

          {tab === "library" && (
            <Library
              refreshKey={dataKey}
              onOpen={openPdf}
              onUpload={openUpload}
              onEdit={(pdf) => setDialog({ mode: "edit", pdf })}
              onReplace={(pdf) => setDialog({ mode: "replace", pdf })}
              onAskAi={(scope) => askAi(scope)}
              onChanged={bumpStats}
              onViewTopics={(p) => { setTopicPreset({ pdfId: p.id, pdfTitle: p.title, sort: "page" }); setTab("topics"); }}
            />
          )}
          {tab === "topics" && <RecordsView key={topicPreset?.pdfId || "all"} preset={topicPreset} refreshKey={dataKey} onOpen={openPdf} onChanged={bumpStats} years={years} />}
          {tab === "revision" && <RevisionView refreshKey={dataKey} onOpen={openPdf} years={years} />}
          {tab === "highlights" && <HighlightsView refreshKey={dataKey} onOpen={openPdf} onChanged={bumpStats} years={years} />}
          {tab === "bookmarks" && <BookmarksView refreshKey={dataKey} onOpen={openPdf} onChanged={bumpStats} />}
          {tab === "ai" && <AiAssistant preset={aiPreset} onPresetUsed={clearPreset} onOpen={openPdf} messages={aiMessages} setMessages={setAiMessages} />}
        </>
      )}

      <UploadDialog
        open={!!dialog}
        mode={dialog?.mode}
        pdf={dialog?.pdf}
        preset={dialog?.preset}
        onClose={() => setDialog(null)}
        onDone={() => { bumpAll(); if (dialog?.mode === "upload") setTab("library"); }}
        onOpenExisting={(p) => openPdf(p)}
      />

      {reader && createPortal(
        <Suspense fallback={<div className="fixed inset-0 z-[960] bg-slate-900/40 flex items-center justify-center text-white text-sm">Opening reader…</div>}>
          <PdfReader
            key={`${reader.pdf.id}-${reader.page}`}
            pdf={reader.pdf}
            initialPage={reader.page}
            onClose={() => { setReader(null); bumpAll(); }}
            onAskAi={askAi}
            onChanged={bumpStats}
          />
        </Suspense>,
        document.body
      )}
    </div>
  );
}
