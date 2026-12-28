import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

// Routes that guests ARE allowed to access — the single source of truth.
// Sidebar.jsx imports this same array so the nav links guests SEE always
// match the routes they're actually ALLOWED to reach (previously these were
// two separately-maintained lists that drifted apart).
export const GUEST_ALLOWED = [
  "/dashboard",
  "/community",
  "/js-compiler",
  "/json-parser",
  "/regex-tester",
  "/cron-builder",
  "/jwt-decoder",
  "/study",
  "/api-tester",
  "/background-remover",
  "/devtools", // covers the Mock API Generator tab (?tool=mock-api) — public, no AI cost
  "/meetings", // the invite-list view needs login, but the join-by-code box is intentionally open to guests
  // Readable from the copy on this device without an account (see LOCAL_READ).
  "/grammar-words",
  "/general-awareness",
];

// Pages that open even with nobody signed in — not even a guest — showing
// the copy saved on this device: English Rules notes, the Grammar Words copy
// and the General Awareness copy. They are read-only until you sign in.
export const LOCAL_READ = ["/grammar-words", "/general-awareness"];

// Exact match on the prefix, or the prefix followed by "/" or "?" — a plain
// `path.startsWith(p)` would let "/study" in the list above also match
// "/study-advanced" (wrong page, no guest support) since it's a literal
// string-prefix match with no path-segment boundary. This bit us for real:
// guests could see + open "AI Study Lab" only to have its API calls bounce
// them to /login once the page tried to fetch data as a real user.
export function isGuestAllowedPath(path) {
  return GUEST_ALLOWED.some(
    (p) => path === p || path.startsWith(p + "/") || path.startsWith(p + "?"),
  );
}

export default function ProtectedRoute({ children, path, adminOnly = false, signedOut = null }) {
  const { user, loading } = useAuth();

  // Offline reading must not wait on the session check, which needs the network.
  if (!user && signedOut && LOCAL_READ.includes(path)) return signedOut;

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-slate-400">
        Loading...
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (user.isGuest && path && !isGuestAllowedPath(path)) {
    return <Navigate to="/dashboard" replace />;
  }

  if (adminOnly && user.role !== "admin" && user.role !== "sub_admin") {
    return <Navigate to="/dashboard" replace />;
  }

  return children;
}
