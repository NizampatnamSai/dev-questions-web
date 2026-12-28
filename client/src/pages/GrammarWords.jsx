import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import toast from "react-hot-toast";
import api from "../api/axios";
import StatsCard from "../components/StatsCard";
import ConfirmModal from "../components/ConfirmModal";
import useConfirm from "../hooks/useConfirm";
import WordForm from "../components/grammar/WordForm";
import CsvImport from "../components/grammar/CsvImport";
import BulkPaste from "../components/grammar/BulkPaste";
import WordsList from "../components/grammar/WordsList";
import RulesReader from "../components/grammar/RulesReader";
import WordLookup from "../components/grammar/WordLookup";
import { apiError } from "../utils/grammarParse";
import { hasSession } from "../utils/offlineStore";
import { getWordsCopy, refreshWordsCopy, wordStats } from "../utils/grammarWordsOffline";
import useOnline from "../hooks/useOnline";

const TABS = [
  { id: "rules", label: "English Rules", short: "Rules", icon: "📘" },
  { id: "lookup", label: "Look Up Meaning", short: "Look Up", icon: "🔎" },
  { id: "single", label: "Add One Word", short: "Add One", icon: "✍️" },
  { id: "csv", label: "CSV Import", short: "CSV", icon: "📄" },
  { id: "paste", label: "Bulk Paste", short: "Paste", icon: "📋" },
];
const TAB_KEY = "devquiz_grammar_tab";

// Tabs that need the server; the English Rules tab works offline and signed out.
const ONLINE_TABS = new Set(["lookup", "single", "csv", "paste"]);

export default function GrammarWords() {
  const signedIn = hasSession();
  const online = useOnline();
  const [tab, setTab] = useState(() => {
    if (!hasSession()) return "rules";
    try {
      return localStorage.getItem(TAB_KEY) || "lookup";
    } catch {
      return "lookup";
    }
  });
  const [source, setSource] = useState("server"); // where the words list is showing from
  const [stats, setStats] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const { confirm, confirmProps } = useConfirm();
  const searchRef = useRef(null);

  const statsFromCopy = useCallback(async () => {
    const copy = await getWordsCopy();
    setStats(wordStats(copy?.items || []));
  }, []);

  const loadStats = useCallback(async () => {
    if (!hasSession()) { statsFromCopy(); return; }
    try {
      const { data } = await api.get("/grammar-words/stats");
      setStats(data);
    } catch {
      /* stats are non-critical; the list shows its own error */
      statsFromCopy();
    }
  }, [statsFromCopy]);

  useEffect(() => { loadStats(); }, [loadStats]);

  // Keep the on-device copy of the words current, for offline / signed-out
  // reading, and reload the list and stats when the connection comes or goes.
  const firstOnline = useRef(true);
  useEffect(() => {
    if (online) refreshWordsCopy();
    if (firstOnline.current) { firstOnline.current = false; return; }
    setRefreshKey((k) => k + 1);
    loadStats();
  }, [online, loadStats]);

  // "/" focuses search, like most search-first tools.
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || "").toLowerCase();
      if (e.key === "/" && !["input", "textarea", "select"].includes(tag) && !e.target?.isContentEditable) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const chooseTab = (id) => {
    setTab(id);
    try { localStorage.setItem(TAB_KEY, id); } catch { /* ignore */ }
  };

  const refreshAll = useCallback(() => {
    setRefreshKey((k) => k + 1);
    loadStats();
    refreshWordsCopy({ force: true });
  }, [loadStats]);

  const changedHere = useCallback(() => {
    loadStats();
    refreshWordsCopy({ force: true });
  }, [loadStats]);

  const canEditWords = signedIn && online && source === "server";

  const addOne = async (values) => {
    try {
      const { data } = await api.post("/grammar-words", values);
      toast.success(`“${data.word}” saved`);
      refreshAll();
      return true;
    } catch (err) {
      toast.error(apiError(err, "Couldn't save the word"));
      return false;
    }
  };

  const fmt = (n) => (stats ? n.toLocaleString() : "…");

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100">📖 Grammar Words Manager</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Your permanent vocabulary — add the words you learn each day, then search them by word or by meaning.
          Your English Rules notes and a copy of your words stay on this device, so you can read them offline too.
        </p>
      </div>

      {(!signedIn || !online) && (
        <p className="text-[13px] rounded-xl px-3 py-2 bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200" role="status">
          {!online ? "📴 You're offline." : "🔓 You're not signed in."} English Rules works fully here; your words show from the copy saved on this device.
        </p>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatsCard icon="📚" label="Total Words" value={fmt(stats?.total ?? 0)} accent="from-indigo-400 to-purple-500" />
        <StatsCard icon="☀️" label="Added Today" value={fmt(stats?.today ?? 0)} accent="from-amber-400 to-orange-500" delay={0.05} />
        <StatsCard icon="🗓️" label="This Week" value={fmt(stats?.week ?? 0)} accent="from-emerald-400 to-teal-500" delay={0.1} />
        <StatsCard icon="📆" label="This Month" value={fmt(stats?.month ?? 0)} accent="from-cyan-400 to-blue-500" delay={0.15} />
      </div>

      <div className="glass-card p-4 sm:p-5 space-y-4">
        <div className="flex gap-1 p-1 rounded-xl bg-slate-100 dark:bg-white/5 overflow-x-auto no-scrollbar" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => chooseTab(t.id)}
              className={`flex-1 shrink-0 px-2 sm:px-3 py-2 rounded-lg text-sm font-semibold whitespace-nowrap transition ${
                tab === t.id
                  ? "bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-300 shadow-sm"
                  : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              }`}
            >
              <span className="mr-1">{t.icon}</span>
              <span className="sm:hidden">{t.short}</span>
              <span className="hidden sm:inline">{t.label}</span>
            </button>
          ))}
        </div>

        {/* Kept mounted (just hidden) so switching tabs never loses a half-edited preview. */}
        <div hidden={tab !== "rules"}>
          <RulesReader confirm={confirm} />
        </div>
        {ONLINE_TABS.has(tab) && !canEditWords && (
          <div className="text-center py-8 text-sm text-slate-500 dark:text-slate-400">
            <p className="text-3xl mb-2">{signedIn ? "📴" : "🔐"}</p>
            {signedIn ? (tab === "lookup" ? "Looking up meanings needs an internet connection." : "Adding words needs an internet connection.") : "Sign in to look up and add words to your vocabulary."}
            <br />
            <button type="button" onClick={() => chooseTab("rules")} className="mt-2 text-indigo-500 hover:underline text-xs">Read your English Rules instead →</button>
          </div>
        )}
        <div hidden={tab !== "lookup" || !canEditWords}>
          <WordLookup onSave={addOne} />
        </div>
        <div hidden={tab !== "single" || !canEditWords}>
          <WordForm onSubmit={addOne} resetOnSuccess />
        </div>
        <div hidden={tab !== "csv" || !canEditWords}>
          <CsvImport onImported={refreshAll} />
        </div>
        <div hidden={tab !== "paste" || !canEditWords}>
          <BulkPaste onImported={refreshAll} />
        </div>
      </div>

      <WordsList ref={searchRef} refreshKey={refreshKey} onChanged={changedHere} confirm={confirm} onSourceChange={setSource} />

      <ConfirmModal {...confirmProps} />
    </motion.div>
  );
}
