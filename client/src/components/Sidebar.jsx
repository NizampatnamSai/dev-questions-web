import { useState, useMemo, useEffect, memo } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { useWeather } from "../context/WeatherContext";
import { STATES_CAPITALS } from "../data/statesCapitals";
import api from "../api/axios";
import ConfirmModal from "./ConfirmModal";
import GuestLockedModal from "./GuestLockedModal";
import { isGuestAllowedPath } from "./ProtectedRoute";
import SharedToggle from "./Toggle";
import usePublicAppConfig from "../hooks/usePublicAppConfig";

const BASE_LINKS = [
  // Requested order (top 12)
  { to: "/dashboard", label: "Dashboard", icon: "📊" },
  { to: "/messages", label: "Messages", icon: "💬" },
  { to: "/workboard", label: "Work Board", icon: "📋" },
  { to: "/community", label: "Community", icon: "🌍" },
  { to: "/ask", label: "Ask AI", icon: "🤖" },
  { to: "/js-coding", label: "JS Coding", icon: "💻" },
  { to: "/generate", label: "AI Generator", icon: "✨" },
  {
    to: "/study-advanced",
    label: "🧠 AI Study Lab",
    icon: "⭐",
    highlight: true,
  },
  { to: "/drafts", label: "Drafts", icon: "💾" },
  { to: "/my-tasks", label: "My Tasks", icon: "📋", hideForAdmin: true },
  { to: "/json-parser", label: "JSON Parser", icon: "🔍" },
  { to: "/js-compiler", label: "JS Compiler", icon: "⚡" },
  { to: "/ts-compiler", label: "TS Compiler", icon: "🔷" },
  { to: "/regex-tester", label: "Regex Tester", icon: "🧬" },
  { to: "/cron-builder", label: "Cron Builder", icon: "⏰" },
  { to: "/jwt-decoder", label: "JWT Decoder", icon: "🔑" },
  { to: "/api-tester", label: "API Tester", icon: "📡" },
  { to: "/snippets", label: "Snippet Library", icon: "📚" },
  { to: "/resume-analyzer", label: "Resume & ATS Analyzer", icon: "📄" },
  { to: "/background-remover", label: "Background Remover", icon: "🖼️" },
  { to: "/notes", label: "Notes", icon: "📝" },
  { to: "/grammar-words", label: "Grammar Words", icon: "📖" },
  { to: "/general-awareness", label: "General Awareness", icon: "📰" },
  { to: "/challenge", label: "JS Challenge", icon: "🧩" },
  { to: "/progress", label: "My Progress", icon: "📈" },
  // Remaining, in previous relative order
  { to: "/quiz", label: "Quiz Mode", icon: "🧠" },
  { to: "/study", label: "Study Hub", icon: "📚" },
  { to: "/ibps-po", label: "IBPS PO Prep", icon: "🏛️", configFlag: "ibps_po_enabled" },
  { to: "/mock-interview", label: "Mock Interview", icon: "🎯" },
  { to: "/typing-race", label: "Typing Race", icon: "⌨️" },
  { to: "/mini-sudoku", label: "Mini Sudoku", icon: "🧩" },
  { to: "/flashcards", label: "Flashcards", icon: "🃏" },
  { to: "/my-questions", label: "My Questions", icon: "📝" },
  { to: "/my-answers", label: "My Answers", icon: "✍️" },
  { to: "/bookmarks", label: "Bookmarks", icon: "🔖" },
  { to: "/leaderboard", label: "Leaderboard", icon: "🏆" },
  { to: "/search", label: "Advanced Search", icon: "🔎" },
  { to: "/recommendations", label: "Recommended", icon: "💡" },
  { to: "/roadmap", label: "Learning Path", icon: "🗺️" },
  { to: "/timed-challenge", label: "Timed Challenge", icon: "⏱️" },
  { to: "/notifications", label: "Notifications", icon: "🔔" },
  { to: "/my-feedback", label: "My Feedback", icon: "💬", hideForAdmin: true },
  { to: "/guide", label: "Project Guide", icon: "🗺️" },
  // { to: "/jobs", label: "Recent Jobs", icon: "💼" }, // disabled for now
  { to: "/meetings", label: "Meetings", icon: "📹" },
  // My Profile moved to the bottom, per request
  { to: "/profile", label: "My Profile", icon: "👤" },
];
// exact match prevents /admin matching /admin/export etc.
const ADMIN_LINK = {
  to: "/admin",
  label: "Admin Panel",
  icon: "👑",
  exact: true,
};
const ADMIN_EXPORT_LINK = {
  to: "/admin/export",
  label: "Export Data",
  icon: "📥",
  exact: true,
};
const ADMIN_FEEDBACK_LINK = {
  to: "/admin/feedback",
  label: "Feedbacks",
  icon: "💬",
  exact: true,
};
const ADMIN_TASKS_LINK = {
  to: "/admin/tasks",
  label: "Task Manager",
  icon: "📋",
  exact: true,
};
const ADMIN_API_DOCS_LINK = {
  to: "/api-docs",
  label: "API Docs",
  icon: "📚",
  exact: true,
};
const ADMIN_FEATURES_DOC_LINK = {
  to: "/admin/features-doc",
  label: "Features & Docs",
  icon: "📖",
  exact: true,
};

function Toggle({ on, onToggle, color = "bg-indigo-500" }) {
  return <SharedToggle on={on} onToggle={onToggle} color={color} size="sm" />;
}

const DEV_TOOL_LINKS = [
  { to: "/devtools?tool=ts", icon: "🔷", label: "TS Adder" },
  { to: "/devtools?tool=errors", icon: "🐛", label: "Error Finder" },
  { to: "/devtools?tool=breaks", icon: "💥", label: "Break Finder" },
  { to: "/devtools?tool=js", icon: "⚡", label: "JS Compiler" },
  { to: "/devtools?tool=git", icon: "🐙", label: "AI Assistant · Git" },
  { to: "/devtools?tool=tests", icon: "🧪", label: "AI Assistant · Tests" },
  { to: "/devtools?tool=concept", icon: "📖", label: "AI Assistant · Docs" },
  { to: "/devtools?tool=sql-query", icon: "🗄️", label: "AI Assistant · SQL" },
  { to: "/devtools?tool=reactperf", icon: "🚀", label: "React Performance" },
  { to: "/devtools?tool=mock-api", icon: "🎲", label: "Mock API Generator" },
  { to: "/devtools?tool=css-calculator", icon: "📐", label: "CSS Calculator" },
];

function DevToolsGroup({ textMuted }) {
  // const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const fullPath = location.pathname + location.search;
  const isDevToolRoute = DEV_TOOL_LINKS.some((link) => link.to === fullPath);
  const [open, setOpen] = useState(isDevToolRoute);

  useEffect(() => {
    const isDevToolRoute = DEV_TOOL_LINKS.some((link) => link.to === fullPath);

    setOpen(isDevToolRoute);
  }, [fullPath]);
  return (
    <div
      className={`rounded-xl overflow-hidden transition-all duration-200 ${
        isDevToolRoute || open ? "nav-active-light shadow-sm" : ""
      }`}
    >
      <button
        onClick={() => setOpen((v) => !v)}
        className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium transition-all duration-200 ${
          isDevToolRoute
            ? "nav-active-light"
            : `${textMuted} hover:bg-black/5 dark:hover:bg-white/8`
        }`}
      >
        <span className="text-base">🛠️</span>
        <span className="flex-1 text-left">Dev Tools</span>
        {/* {isDevToolRoute && (
          <motion.div
            layoutId="nav-pill"
            className="ml-auto w-1.5 h-1.5 rounded-full bg-indigo-500 dark:bg-cyan-400"
          />
        )} */}
        <span className="text-xs opacity-60">{open ? "▲" : "▼"}</span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden border-t border-black/5 dark:border-white/8 "
          >
            {DEV_TOOL_LINKS.map((link) => {
              const isActive = fullPath === link.to;

              return (
                <button
                  key={link.to}
                  onClick={() => navigate(link.to)}
                  className={`w-full flex items-center gap-3 px-5 py-2 text-sm transition-all
        ${
          isActive
            ? "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300"
            : `${textMuted} hover:bg-black/5 dark:hover:bg-white/8`
        }`}
                >
                  <span>{link.icon}</span>
                  <span>{link.label}</span>
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// Hoisted to module scope — motion(NavLink) creates a brand-new component
// TYPE every time it's called. Declaring it inside Sidebar's function body
// meant a fresh type on every single render, which made React treat every
// one of the ~48 nav links as an entirely new component on every route change
// (since Sidebar re-renders on navigation via useLocation) — forcing a full
// unmount+remount of all 48 DOM nodes instead of a normal update. This was
// the actual source of "desktop feels laggy" complaints; only display:none
// on mobile (not full unmount) meant mobile never paid this cost.
const MotionNavLink = motion(NavLink);

const iconVariants = {
  initial: { scale: 1, rotate: 0 },
  hover: { scale: 1.2, rotate: 5, transition: { type: "spring", stiffness: 400, damping: 10 } },
};

function Sidebar() {
  const { user, logout } = useAuth();
  const [confirmLogout, setConfirmLogout] = useState(false);
  const { theme, toggleTheme, snow, toggleSnow } = useTheme();
  const {
    enabled,
    toggleEnabled,
    manual,
    setManualCondition,
    manualLoc,
    setManualLocation,
    activeCondition,
    meta,
    CONDITION_META,
    temp,
    locName,
    loading,
    error,
    locDenied,
  } = useWeather();
  const navigate = useNavigate();

  const [stateSearch, setStateSearch] = useState("");

  const appConfig = usePublicAppConfig();
  const isAdmin = user?.role === "admin";
  const isAnyAdmin = isAdmin || user?.role === "sub_admin";
  // Links tied to an admin on/off switch (configFlag) are hidden from regular
  // users while that switch is off; admins keep seeing them.
  const baseFiltered = BASE_LINKS.filter(
    (l) =>
      !(isAdmin && l.hideForAdmin) &&
      !(l.configFlag && !isAnyAdmin && appConfig?.[l.configFlag] === false),
  );
  const allLinks = isAdmin
    ? [
        ...baseFiltered,
        ADMIN_LINK,
        ADMIN_EXPORT_LINK,
        ADMIN_FEEDBACK_LINK,
        ADMIN_TASKS_LINK,
        ADMIN_API_DOCS_LINK,
        ADMIN_FEATURES_DOC_LINK,
      ]
    : baseFiltered;

  // Guests now see every nav item (previously the disallowed ones were
  // filtered out entirely) — locked ones render blurred and open a
  // login/signup prompt instead of navigating.
  const links = allLinks;
  const [lockedOpen, setLockedOpen] = useState(false);

  const initials = user?.name
    ?.split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const isStormy = activeCondition === "stormy";
  const textMuted = isStormy
    ? "text-slate-300"
    : "text-slate-500 dark:text-slate-400";
  const location = useLocation();
  const fullPath = location.pathname + location.search;

  return (
    <aside className="hidden md:flex md:flex-col w-64 h-screen sticky top-0 sidebar-light glass border-r border-black/5 dark:border-white/10 p-5 overflow-y-auto">
      {/* Logo + Bell */}
      <motion.div
        className="flex items-center gap-2.5 mb-8 px-1"
        initial={{ opacity: 0, x: -20 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.5 }}
      >
        <div className="relative flex-shrink-0">
          <img
            src="/logo192.png"
            alt="Dev Life"
            className="w-9 h-9 rounded-xl shadow-lg shadow-indigo-500/30"
          />
          <span className="absolute -bottom-1 -right-1.5 text-[7px] font-extrabold leading-none px-1 py-0.5 rounded-full bg-indigo-600 text-white border-2 border-white dark:border-slate-950 shadow-sm">
            AI
          </span>
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-base font-bold tracking-tight gradient-text flex items-center gap-1.5">
            Dev Life
            <span className="inline-flex items-center leading-none text-[9px] font-bold tracking-wide py-[3px] px-[5px] rounded-md bg-indigo-100 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300">
              AI
            </span>
          </p>
          <p className="text-[10px] text-slate-400 -mt-0.5">
            Your Dev Companion
          </p>
        </div>
      </motion.div>

      {/* Nav */}
      <nav className="flex-1 space-y-0.5">
        {links.map((link, i) => {
          const locked = user?.isGuest && !isGuestAllowedPath(link.to);
          return (
            <motion.div
              key={link.to}
              initial={{ opacity: 0, x: -16 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.05 + 0.1 }}
            >
              <MotionNavLink
                to={link.to}
                end={!!link.exact}
                initial="initial"
                whileHover="hover"
                onClick={(e) => {
                  if (locked) {
                    e.preventDefault();
                    setLockedOpen(true);
                  }
                }}
                className={({ isActive }) => {
                  const active = link.activeMatch
                    ? fullPath === link.activeMatch
                    : isActive;
                  return `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 ${
                    locked
                      ? `${textMuted} cursor-pointer hover:bg-black/5 dark:hover:bg-white/8`
                      : active
                        ? "nav-active-light shadow-sm"
                        : `${textMuted} hover:bg-black/5 dark:hover:bg-white/8`
                  }`;
                }}
              >
                {({ isActive }) => {
                  const active = link.activeMatch
                    ? fullPath === link.activeMatch
                    : isActive;
                  return (
                    <>
                      <motion.span
                        variants={iconVariants}
                        className={`text-base ${locked ? "blur-[1.5px] select-none opacity-70" : ""}`}
                      >
                        {link.icon}
                      </motion.span>
                      <span className={locked ? "select-none opacity-70" : ""}>
                        {link.label}
                      </span>
                      {locked && (
                        <span className="ml-auto text-xs" title="Login required">
                          🔒
                        </span>
                      )}
                      {active && !locked && (
                        // Plain conditional render, not a layoutId shared-layout
                        // animation — that variant measured element position via
                        // getBoundingClientRect() across the whole 48-link list
                        // on every single route change, which is real, repeated
                        // desktop-only cost (this list is only display:none, not
                        // unmounted, on mobile, so mobile never paid for it).
                        <div className="ml-auto w-1.5 h-1.5 rounded-full bg-indigo-500 dark:bg-cyan-400" />
                      )}
                    </>
                  );
                }}
              </MotionNavLink>
            </motion.div>
          );
        })}
      </nav>

      <GuestLockedModal open={lockedOpen} onClose={() => setLockedOpen(false)} />

      {/* Dev Tools section */}
      {!user?.isGuest && (
        <div className="mt-3 mb-1">
          <DevToolsGroup textMuted={textMuted} />
        </div>
      )}

      {/* Bottom controls */}
      <div className="border-t border-black/5 dark:border-white/10 pt-4 space-y-1.5">
        {/* Theme */}
        <div
          onClick={toggleTheme}
          role="button"
          className={`w-full flex items-center gap-3 text-sm px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 transition-all cursor-pointer ${textMuted}`}
        >
          <motion.span
            key={theme}
            initial={{ rotate: -30, opacity: 0 }}
            animate={{ rotate: 0, opacity: 1 }}
            className="text-base"
          >
            {theme === "dark" ? "🌙" : "☀️"}
          </motion.span>
          <span className="flex-1 text-left">
            {theme === "dark" ? "Dark mode" : "Light mode"}
          </span>
          <Toggle
            on={theme === "dark"}
            onToggle={toggleTheme}
            color="bg-indigo-500"
          />
        </div>

        {/* Snow */}
        <div
          onClick={toggleSnow}
          role="button"
          className={`w-full flex items-center gap-3 text-sm px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 transition-all cursor-pointer ${textMuted}`}
        >
          <motion.span
            animate={{ rotate: snow ? [0, 15, -15, 0] : 0 }}
            transition={{
              duration: 0.5,
              repeat: snow ? Infinity : 0,
              repeatDelay: 2,
            }}
            className="text-base"
          >
            ❄️
          </motion.span>
          <span className="flex-1 text-left">Snowfall</span>
          <Toggle on={snow} onToggle={toggleSnow} color="bg-cyan-400" />
        </div>

        {/* Weather BG */}
        <div>
          <div
            onClick={toggleEnabled}
            role="button"
            className={`w-full flex items-center gap-3 text-sm px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 transition-all cursor-pointer ${textMuted}`}
          >
            <motion.span
              animate={{ y: [0, -2, 0] }}
              transition={{ duration: 2, repeat: Infinity, repeatDelay: 1 }}
              className="text-base"
            >
              {activeCondition ? (meta?.icon ?? "🌤️") : "🌤️"}
            </motion.span>
            <div className="flex-1 text-left">
              <p>Weather BG</p>
              {enabled && activeCondition && (
                <p className="text-[10px] text-indigo-400 dark:text-cyan-400 -mt-0.5">
                  {meta?.icon} {meta?.label}
                  {temp !== null ? ` · ${temp}°C` : ""}
                  {locName ? ` · ${locName}` : ""}
                </p>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <Toggle
                on={enabled}
                onToggle={toggleEnabled}
                color="bg-emerald-500"
              />
              <motion.span
                animate={{ rotate: enabled ? 180 : 0 }}
                className={`text-xs ${textMuted}`}
              >
                ▾
              </motion.span>
            </div>
          </div>

          {/* Weather panel — only visible when enabled */}
          <AnimatePresence>
            {enabled && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <div className="mx-2 mb-1 p-3 rounded-xl bg-black/5 dark:bg-white/5 space-y-3">
                  {/* ── Location section ── always visible when enabled ── */}
                  <div>
                    <p
                      className={`text-[10px] font-medium uppercase tracking-wide mb-2 ${textMuted}`}
                    >
                      📍 Location
                    </p>

                    {/* Loading */}
                    {loading && (
                      <p className="text-xs text-slate-400 animate-pulse mb-1.5">
                        Fetching weather…
                      </p>
                    )}

                    {/* Current location badge */}
                    {!loading && (locName || manualLoc) && (
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-[11px] text-indigo-500 dark:text-cyan-400 font-medium">
                          {manualLoc
                            ? `📍 ${manualLoc.capital}, ${manualLoc.state}`
                            : `📍 ${locName}`}
                          {temp !== null && ` · ${temp}°C`}
                        </p>
                        {manualLoc && (
                          <button
                            onClick={() => setManualLocation(null)}
                            className="text-[10px] text-slate-400 hover:text-red-400 transition-colors ml-2 flex-shrink-0"
                          >
                            ✕ GPS
                          </button>
                        )}
                      </div>
                    )}

                    {/* Denied warning */}
                    {locDenied && !manualLoc && (
                      <p className="text-[10px] text-amber-500 font-medium mb-1.5">
                        ⚠️ GPS denied — select a city below
                      </p>
                    )}

                    {/* Error */}
                    {error && !locDenied && (
                      <p className="text-xs text-red-400 mb-1.5">{error}</p>
                    )}

                    {/* Search */}
                    <input
                      value={stateSearch}
                      onChange={(e) => setStateSearch(e.target.value)}
                      placeholder="Search state or city…"
                      className="w-full text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-white/80 dark:bg-white/5 outline-none focus:border-indigo-400 dark:focus:border-cyan-400 text-slate-700 dark:text-slate-200 placeholder:text-slate-400"
                    />

                    {/* State/capital list */}
                    <div className="max-h-32 overflow-y-auto rounded-lg mt-1 space-y-0.5">
                      {/* GPS option (if not denied) */}
                      {!locDenied && (
                        <button
                          onClick={() => {
                            setManualLocation(null);
                            setStateSearch("");
                          }}
                          className={`w-full text-left text-xs px-2 py-1.5 rounded-lg transition-all ${
                            !manualLoc
                              ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-medium"
                              : "hover:bg-black/5 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400"
                          }`}
                        >
                          📡 Use my GPS location
                        </button>
                      )}

                      {/* States list */}
                      {STATES_CAPITALS.filter(
                        (s) =>
                          !stateSearch ||
                          s.state
                            .toLowerCase()
                            .includes(stateSearch.toLowerCase()) ||
                          s.capital
                            .toLowerCase()
                            .includes(stateSearch.toLowerCase()),
                      ).map((s) => (
                        <button
                          key={s.state}
                          onClick={() => {
                            setManualLocation(s);
                            setStateSearch("");
                          }}
                          className={`w-full text-left text-xs px-2 py-1.5 rounded-lg transition-all ${
                            manualLoc?.state === s.state
                              ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-medium"
                              : "hover:bg-black/5 dark:hover:bg-white/10 text-slate-600 dark:text-slate-300"
                          }`}
                        >
                          <span className="font-medium">{s.capital}</span>
                          <span className="text-slate-400 dark:text-slate-500 ml-1 text-[10px]">
                            — {s.state}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* ── Condition override ── */}
                  <div className="border-t border-black/5 dark:border-white/5 pt-3">
                    <p
                      className={`text-[10px] font-medium uppercase tracking-wide mb-2 ${textMuted}`}
                    >
                      Condition override
                    </p>
                    <div className="grid grid-cols-3 gap-1">
                      <button
                        onClick={() => setManualCondition("")}
                        className={`text-xs py-1 px-1.5 rounded-lg transition-all text-center border ${
                          !manual
                            ? "border-indigo-400 bg-indigo-500/15 text-indigo-600 dark:text-indigo-300"
                            : "border-transparent hover:bg-black/5 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400"
                        }`}
                      >
                        🌡 Auto
                      </button>
                      {Object.entries(CONDITION_META).map(([key, val]) => (
                        <button
                          key={key}
                          onClick={() => setManualCondition(key)}
                          className={`text-xs py-1 px-1.5 rounded-lg transition-all text-center border ${
                            manual === key
                              ? "border-indigo-400 bg-indigo-500/15 text-indigo-600 dark:text-indigo-300"
                              : "border-transparent hover:bg-black/5 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400"
                          }`}
                        >
                          {val.icon} {val.label}
                        </button>
                      ))}
                    </div>
                    {manual && (
                      <p className={`text-[10px] mt-1.5 ${textMuted}`}>
                        Override active — ignores location weather
                      </p>
                    )}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* APK Download */}
        <a
          href="/devquiz.apk"
          download="DevQuiz.apk"
          className={`w-full flex items-center gap-3 text-sm px-3 py-2.5 rounded-xl hover:bg-black/5 dark:hover:bg-white/10 transition-all cursor-pointer ${textMuted}`}
        >
          <span className="text-base">📱</span>
          <span className="flex-1 text-left">Android App</span>
          <span className="text-[10px] font-semibold text-indigo-500 dark:text-cyan-400 bg-indigo-50 dark:bg-indigo-500/10 px-2 py-0.5 rounded-md">
            ↓ APK
          </span>
        </a>
      </div>
    </aside>
  );
}

// Sidebar takes no props, so this makes it immune to re-rendering just
// because its parent layout re-rendered (e.g. every keystroke in Admin.jsx's
// search box) — it now only re-renders from its own hooks (route change,
// theme, auth, weather). It's CSS-hidden (not unmounted) below the md
// breakpoint, so this mainly matters for real desktop-width sessions, where
// its ~48 individually framer-motion-animated links (including a shared
// layoutId "active pill") were previously redoing layout work on every
// unrelated re-render of whatever page was open next to it.
export default memo(Sidebar);
