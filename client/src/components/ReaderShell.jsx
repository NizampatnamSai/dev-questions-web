import { Link, NavLink } from "react-router-dom";
import useOnline from "../hooks/useOnline";

// The frame for the pages that open with nobody signed in (LOCAL_READ in
// ProtectedRoute): no sidebar or account menus — those need a session —
// just the offline-readable pages and a way to sign in.
const LINKS = [
  { to: "/grammar-words", label: "Grammar & English Rules", short: "Grammar", icon: "📖" },
  { to: "/general-awareness", label: "General Awareness", short: "GA", icon: "📰" },
];

export default function ReaderShell({ children }) {
  const online = useOnline();
  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-30 bg-white/90 dark:bg-slate-950/90 backdrop-blur border-b border-black/5 dark:border-white/10">
        <div className="max-w-6xl mx-auto px-4 py-2.5 flex items-center gap-3">
          <img src="/logo192.png" alt="" className="w-7 h-7 rounded-lg" />
          <span className="font-bold text-sm gradient-text hidden sm:inline">Dev Life</span>
          <nav className="flex gap-1 flex-1 min-w-0 overflow-x-auto no-scrollbar" aria-label="Offline reading">
            {LINKS.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                className={({ isActive }) =>
                  `shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    isActive
                      ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200"
                      : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5"
                  }`
                }
              >
                <span aria-hidden="true">{l.icon}</span> <span className="sm:hidden">{l.short}</span><span className="hidden sm:inline">{l.label}</span>
              </NavLink>
            ))}
          </nav>
          <Link to="/login" className="shrink-0 btn-primary text-xs !px-3 !py-1.5">
            {online ? "Sign in" : "Sign in (needs internet)"}
          </Link>
        </div>
      </header>
      <main className="flex-1 w-full max-w-6xl mx-auto p-4 md:p-6 pb-16">{children}</main>
    </div>
  );
}
