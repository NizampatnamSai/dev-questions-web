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
import { apiError } from "../utils/grammarParse";

const TABS = [
  { id: "single", label: "Add One Word", short: "Add One", icon: "✍️" },
  { id: "csv", label: "CSV Import", short: "CSV", icon: "📄" },
  { id: "paste", label: "Bulk Paste", short: "Paste", icon: "📋" },
];
const TAB_KEY = "devquiz_grammar_tab";

export default function GrammarWords() {
  const [tab, setTab] = useState(() => {
    try {
      return localStorage.getItem(TAB_KEY) || "paste";
    } catch {
      return "paste";
    }
  });
  const [stats, setStats] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const { confirm, confirmProps } = useConfirm();
  const searchRef = useRef(null);

  const loadStats = useCallback(async () => {
    try {
      const { data } = await api.get("/grammar-words/stats");
      setStats(data);
    } catch {
      /* stats are non-critical; the list shows its own error */
    }
  }, []);

  useEffect(() => { loadStats(); }, [loadStats]);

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
  }, [loadStats]);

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
        </p>
      </div>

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
        <div hidden={tab !== "single"}>
          <WordForm onSubmit={addOne} resetOnSuccess />
        </div>
        <div hidden={tab !== "csv"}>
          <CsvImport onImported={refreshAll} />
        </div>
        <div hidden={tab !== "paste"}>
          <BulkPaste onImported={refreshAll} />
        </div>
      </div>

      <WordsList ref={searchRef} refreshKey={refreshKey} onChanged={loadStats} confirm={confirm} />

      <ConfirmModal {...confirmProps} />
    </motion.div>
  );
}
