import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { useAuth } from "../context/AuthContext";
import { useClickOutside } from "../hooks/useClickOutside";
import usePublicAppConfig from "../hooks/usePublicAppConfig";

// Keep in sync with Sidebar.jsx BASE_LINKS + admin links
const PAGES = [
  {
    to: "/dashboard",
    label: "Dashboard",
    icon: "📊",
    keywords: "home overview",
  },
  {
    to: "/messages",
    label: "Messages",
    icon: "💬",
    keywords: "chat admin private message",
  },
  {
    to: "/workboard",
    label: "Work Board",
    icon: "📋",
    keywords: "work tasks daily standup",
  },
  {
    to: "/meetings",
    label: "Meetings",
    icon: "📹",
    keywords: "meetings call video schedule calendar",
  },
  {
    to: "/challenge",
    label: "JS Challenge",
    icon: "🧩",
    keywords: "javascript challenge 30 days",
  },
  {
    to: "/generate",
    label: "AI Generator",
    icon: "✨",
    keywords: "ai generate question",
  },
  {
    to: "/quiz",
    label: "Quiz Mode",
    icon: "🧠",
    keywords: "quiz test practice",
  },
  {
    to: "/study",
    label: "Study Hub",
    icon: "📚",
    keywords: "study learn hub ts adder error finder break",
  },
  {
    to: "/study-advanced",
    label: "AI Study Lab",
    icon: "⭐",
    keywords: "ai study lab advanced smart",
  },
  {
    to: "/ibps-po",
    label: "IBPS PO Prep",
    icon: "🏛️",
    configFlag: "ibps_po_enabled",
    keywords:
      "ibps po bank banking prelims mains interview mock test exam competitive probationary officer reasoning quantitative aptitude english sectional",
  },
  {
    to: "/mock-interview",
    label: "Mock Interview",
    icon: "🎯",
    keywords: "mock interview practice dsa",
  },
  {
    to: "/typing-race",
    label: "Typing Race",
    icon: "⌨️",
    keywords: "typing race game wpm speed leaderboard team engagement",
  },
  {
    to: "/mini-sudoku",
    label: "Mini Sudoku",
    icon: "🧩",
    keywords: "sudoku puzzle game daily leaderboard team engagement",
  },
  {
    to: "/flashcards",
    label: "Flashcards",
    icon: "🃏",
    keywords: "flash cards review",
  },
  {
    to: "/progress",
    label: "My Progress",
    icon: "📈",
    keywords: "progress streak score stats",
  },
  {
    to: "/community",
    label: "Community",
    icon: "🌍",
    keywords: "community feed questions",
  },
  {
    to: "/my-questions",
    label: "My Questions",
    icon: "📝",
    keywords: "my questions posted",
  },
  {
    to: "/my-answers",
    label: "My Answers",
    icon: "✍️",
    keywords: "my answers",
  },
  {
    to: "/bookmarks",
    label: "Bookmarks",
    icon: "🔖",
    keywords: "bookmarks saved",
  },
  {
    to: "/leaderboard",
    label: "Leaderboard",
    icon: "🏆",
    keywords: "leaderboard ranking top",
  },
  {
    to: "/profile",
    label: "My Profile",
    icon: "👤",
    keywords: "profile settings account avatar",
  },
  {
    to: "/search",
    label: "Advanced Search",
    icon: "🔎",
    keywords: "advanced search filter author date",
  },
  {
    to: "/recommendations",
    label: "Recommended",
    icon: "💡",
    keywords: "recommendations trending weak areas difficulty",
  },
  {
    to: "/roadmap",
    label: "Learning Path",
    icon: "🗺️",
    keywords: "roadmap learning path react javascript",
  },
  {
    to: "/timed-challenge",
    label: "Timed Challenge",
    icon: "⏱️",
    keywords: "timed challenge speed timer",
  },
  {
    to: "/js-compiler",
    label: "JS Compiler",
    icon: "⚡",
    keywords: "compiler run javascript code",
  },
  {
    to: "/ts-compiler",
    label: "TS Compiler",
    icon: "🔷",
    keywords: "compiler run typescript code types interfaces generics",
  },
  {
    to: "/json-parser",
    label: "JSON Parser",
    icon: "🔍",
    keywords: "json parser formatter minify validate tree",
  },
  {
    to: "/ask",
    label: "Ask AI",
    icon: "🤖",
    keywords: "ask ai chat gpt claude python general query humanize humanise prompt improver image create",
  },
  {
    to: "/notifications",
    label: "Notifications",
    icon: "🔔",
    keywords: "notifications alerts bell",
  },
  {
    to: "/my-feedback",
    label: "My Feedback",
    icon: "💬",
    keywords: "my feedback submitted replies",
    adminOnly: false,
    hideForAdmin: true,
  },
  {
    to: "/my-tasks",
    label: "My Tasks",
    icon: "💬",
    keywords: "my tasks list",
    adminOnly: false,
    hideForAdmin: true,
  },
  {
    to: "/admin/tasks",
    label: "Task Manager",
    icon: "💬",
    keywords: "assigned tasks list",
    adminOnly: true,
    hideForAdmin: false,
  },
  {
    to: "/drafts",
    label: "Drafts",
    icon: "💾",
    keywords: "drafts saved questions",
  },
  {
    to: "/guide",
    label: "Project Guide",
    icon: "📖",
    keywords: "guide project overview",
  },
  // Admin-only pages
  {
    to: "/admin",
    label: "Admin Panel",
    icon: "👑",
    keywords: "admin panel manage users",
    adminOnly: true,
  },
  {
    to: "/admin/export",
    label: "Export Data",
    icon: "📥",
    keywords: "export data csv download",
    adminOnly: true,
  },
  {
    to: "/admin/feedback",
    label: "Feedbacks",
    icon: "💬",
    keywords: "feedbacks admin user feedback replies",
    adminOnly: true,
  },
  {
    to: "/api-docs",
    label: "API Docs",
    icon: "📚",
    keywords: "api docs documentation swagger",
    adminOnly: true,
  },
  {
    to: "/js-coding",
    label: "JS Coding",
    icon: "💻",
    keywords: "js coding questions practice ai generated test cases",
  },
  {
    to: "/regex-tester",
    label: "Regex Tester",
    icon: "🧬",
    keywords: "regex regular expression tester debug pattern match",
  },
  {
    to: "/cron-builder",
    label: "Cron Builder",
    icon: "⏰",
    keywords: "cron builder schedule expression crontab",
  },
  {
    to: "/jwt-decoder",
    label: "JWT Decoder",
    icon: "🔑",
    keywords: "jwt decoder token decode verify",
  },
  {
    to: "/api-tester",
    label: "API Tester",
    icon: "📡",
    keywords: "api tester request postman http headers body auth",
  },
  {
    to: "/snippets",
    label: "Snippet Library",
    icon: "📚",
    keywords: "snippet library code save share reusable",
  },
  {
    to: "/devtools?tool=ts",
    label: "TS Adder",
    icon: "🔷",
    keywords: "typescript adder convert types dev tools",
  },
  {
    to: "/devtools?tool=errors",
    label: "Error Finder",
    icon: "🐛",
    keywords: "error finder bugs code review dev tools",
  },
  {
    to: "/devtools?tool=breaks",
    label: "Break Finder",
    icon: "💥",
    keywords: "break finder runtime risk dev tools",
  },
  {
    to: "/devtools?tool=js",
    label: "JS Compiler",
    icon: "⚡",
    keywords: "javascript compiler run code dev tools",
  },
  {
    to: "/devtools?tool=git",
    label: "AI Dev Assistant · Git",
    icon: "🐙",
    keywords: "git help command assistant dev tools ai",
  },
  {
    to: "/devtools?tool=tests",
    label: "AI Dev Assistant · Tests",
    icon: "🧪",
    keywords: "generate tests jest unit test assistant dev tools ai",
  },
  {
    to: "/devtools?tool=concept",
    label: "AI Dev Assistant · Docs",
    icon: "📖",
    keywords: "explain concept docs api error message assistant dev tools ai",
  },
  {
    to: "/devtools?tool=sql-query",
    label: "AI Dev Assistant · SQL",
    icon: "🗄️",
    keywords: "sql query database select assistant dev tools ai",
  },
  {
    to: "/resume-analyzer",
    label: "Resume & ATS Analyzer",
    icon: "📄",
    keywords: "resume ats analyzer cv job application scan score",
  },
  {
    to: "/devtools?tool=reactperf",
    label: "React Performance Analyzer",
    icon: "🚀",
    keywords: "react performance analyzer rerender memoization useMemo useCallback dev tools ai",
  },
  {
    to: "/background-remover",
    label: "Background Remover",
    icon: "🖼️",
    keywords: "background remover image remove bg photo transparent",
  },
  {
    to: "/notes",
    label: "Notes",
    icon: "📝",
    keywords: "notes personal encrypted private quill google keep",
  },
  {
    to: "/grammar-words",
    label: "Grammar Words Manager",
    icon: "📖",
    keywords: "grammar words vocabulary english meaning dictionary synonyms antonyms import csv rules notes offline",
  },
  {
    to: "/general-awareness",
    label: "General Awareness",
    icon: "📰",
    keywords: "general awareness current affairs ga pdf highlights banking news offline",
  },
  {
    to: "/devtools?tool=mock-api",
    label: "Mock API Generator",
    icon: "🎲",
    keywords: "mock api generator fake data dev tools",
  },
  {
    to: "/devtools?tool=css-calculator",
    label: "CSS Calculator",
    icon: "📐",
    keywords: "css calculator dev tools",
  },
  {
    to: "/admin/features-doc",
    label: "Features & Docs",
    icon: "📖",
    keywords: "features docs documentation admin changelog",
    adminOnly: true,
  },
];

export default function GlobalSearch() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const panelRef = useRef(null);
  const navigate = useNavigate();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin" || user?.role === "sub_admin";

  const appConfig = usePublicAppConfig();

  const visiblePages = PAGES.filter((p) => {
    if (p.adminOnly && !isAdmin) return false;
    if (p.hideForAdmin && isAdmin) return false;
    if (p.configFlag && !isAdmin && appConfig?.[p.configFlag] === false) return false;
    return true;
  });

  const results = query.trim()
    ? visiblePages
        .filter((p) =>
          `${p.label} ${p.keywords}`
            .toLowerCase()
            .includes(query.toLowerCase()),
        )
        .slice(0, 8)
    : visiblePages.slice(0, 8);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  useEffect(() => {
    const handler = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  useClickOutside(panelRef, () => setOpen(false), open);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
    else {
      setQuery("");
      setSelectedIdx(0);
    }
  }, [open]);

  const go = (to) => {
    navigate(to);
    setOpen(false);
  };

  const handleKeyDown = (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIdx((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (results[selectedIdx]) go(results[selectedIdx].to);
    }
  };

  return (
    <>
      {/* Trigger button */}
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/15 text-slate-400 dark:text-slate-400 text-xs transition-all border border-slate-200 dark:border-white/10"
      >
        <span>🔍</span>
        <span className="hidden sm:inline">Search pages…</span>
        <kbd className="hidden sm:inline text-[10px] bg-slate-200 dark:bg-white/10 px-1.5 py-0.5 rounded font-mono">
          ⌘K
        </kbd>
      </button>

      {/* Modal */}
      <AnimatePresence>
        {open && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[9998]"
              onClick={() => setOpen(false)}
            />
            <motion.div
              ref={panelRef}
              initial={{ opacity: 0, scale: 0.95, y: -10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -10 }}
              transition={{ duration: 0.15 }}
              className="fixed top-[10%] sm:top-[20%] left-0 right-0 mx-auto w-[calc(100%-32px)] max-w-md z-[9999]"
            >
              <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-white/10 overflow-hidden">
                <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-100 dark:border-white/10">
                  <span className="text-slate-400">🔍</span>
                  <input
                    ref={inputRef}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder="Search pages…"
                    className="flex-1 bg-transparent outline-none text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400"
                  />
                  <button
                    onClick={() => setOpen(false)}
                    className="text-slate-400 hover:text-slate-200 transition-colors text-xl leading-none px-1"
                    aria-label="Close search"
                  >
                    ✕
                  </button>
                </div>
                <div ref={listRef} className="py-1 max-h-72 overflow-y-auto">
                  {results.length === 0 ? (
                    <p className="text-sm text-slate-400 text-center py-6">
                      No pages found
                    </p>
                  ) : (
                    results.map((p, i) => (
                      <button
                        key={p.to}
                        onClick={() => go(p.to)}
                        onMouseEnter={() => setSelectedIdx(i)}
                        className={`w-full flex items-center gap-3 px-4 py-2.5 transition-colors text-left ${
                          i === selectedIdx
                            ? "bg-indigo-50 dark:bg-indigo-500/15"
                            : "hover:bg-slate-50 dark:hover:bg-white/5"
                        }`}
                      >
                        <span className="text-lg w-7 text-center">
                          {p.icon}
                        </span>
                        <span
                          className={`text-sm font-medium ${i === selectedIdx ? "text-indigo-600 dark:text-indigo-400" : "text-slate-700 dark:text-slate-200"}`}
                        >
                          {p.label}
                        </span>
                        {i === selectedIdx && (
                          <span className="ml-auto text-[10px] text-indigo-400 font-mono">
                            ↵
                          </span>
                        )}
                      </button>
                    ))
                  )}
                </div>
                <div className="hidden sm:flex px-4 py-2 border-t border-slate-100 dark:border-white/10 text-[10px] text-slate-400 gap-3">
                  <span>↑↓ to navigate</span>
                  <span>↵ to open</span>
                  <span>ESC to close</span>
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
