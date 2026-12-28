import { useState, useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import toast from "react-hot-toast";
import api from "../api/axios";
import { useAuth } from "../context/AuthContext";
import Footer from "../components/Footer";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [needsAdminKey, setNeedsAdminKey] = useState(false);
  const [adminKey, setAdminKey] = useState("");
  const { login, enterGuest } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [guestConfig, setGuestConfig] = useState({ guest_mode_enabled: true, guest_mode_message: "" });

  useEffect(() => {
    if (params.get("disabled") === "1") {
      toast.error("Your account has been disabled by admin. Contact support.", {
        duration: 6000,
      });
    }
  }, []);

  useEffect(() => {
    api.get("/admin/app-config/public").then(({ data }) => setGuestConfig(data)).catch(() => {});
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    if (loading) return;
    if (!email || !password) {
      toast.error("Please enter both email and password");
      return;
    }
    if (needsAdminKey && !adminKey) {
      toast.error("Enter the admin secret key to continue");
      return;
    }
    setLoading(true);
    try {
      // Registration-status pre-check only matters on the first attempt —
      // once we're re-submitting just to add the admin key, skip straight to login.
      if (!needsAdminKey) {
        const { data: statusData } = await api.get(
          `/auth/registration-status/${email}`,
        );

        if (statusData.status === "not_found") {
          toast.error("Account not found. Please register first.", {
            duration: 5000,
          });
          setLoading(false);
          return;
        }

        if (statusData.status === "pending") {
          toast.error(
            "Your account is still pending admin approval. Please wait.",
            { duration: 5000 },
          );
          setLoading(false);
          return;
        }

        if (statusData.status === "rejected") {
          const reason = statusData.rejectionReason || "No reason provided";
          toast.error(`Account rejected: ${reason}`, { duration: 6000 });
          setLoading(false);
          return;
        }

        if (statusData.status === "disabled" || statusData.status === "blocked") {
          toast.error("Your account has been disabled. Contact support.", {
            duration: 6000,
          });
          setLoading(false);
          return;
        }
      }

      // If approved, proceed with login
      const result = await login(email, password, needsAdminKey ? adminKey : undefined);
      if (result?.requireAdminKey) {
        setNeedsAdminKey(true);
        toast("🔐 Admin account detected — enter the secret key to continue", { duration: 5000 });
        setLoading(false);
        return;
      }
      const loggedInUser = result;
      const fullName = loggedInUser?.name;
      const displayName = fullName && (fullName.length > 20 ? `${fullName.slice(0, 20)}…` : fullName);
      toast.success(displayName ? `Welcome back, ${displayName}!` : "Welcome back!", { id: "welcome" });
      navigate("/dashboard");
    } catch (err) {
      const detail = err.response?.data?.detail || err.response?.data?.message;
      const message =
        detail ||
        (err.message === "Network Error"
          ? "Network error — check your connection"
          : "Login failed — please try again");
      toast.error(message, { duration: 5000 });
      console.error("Login error:", err.message, err.response?.status);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen flex flex-col items-center justify-center px-4 py-8 bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass-card w-full max-w-md p-8"
      >
        <div className="text-center mb-6">
          <div className="relative inline-block">
            <img
              src="/logo192.png"
              alt="Dev Life"
              className="w-16 h-16 rounded-2xl mx-auto shadow-lg shadow-indigo-500/30"
            />
            <span className="absolute -bottom-1 -right-2 text-[9px] font-extrabold leading-none px-1.5 py-0.5 rounded-full bg-indigo-600 text-white border-2 border-white dark:border-slate-950 shadow-sm">
              AI
            </span>
          </div>
          <h1 className="text-2xl font-bold mt-3 flex items-center justify-center gap-1.5">
            Dev Life
            <span className="inline-flex items-center leading-none text-[10px] font-bold tracking-wide py-[4px] px-[6px] rounded-md bg-indigo-100 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300">
              AI
            </span>
          </h1>
          <p className="text-sm text-slate-400">Your Dev Companion</p>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <input
            type="email"
            required
            placeholder="Email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={loading || needsAdminKey}
            className="w-full px-4 py-2.5 rounded-xl bg-black/20 border border-white/10 focus:outline-none focus:ring-2 focus:ring-cyan-500 text-sm disabled:opacity-60"
          />
          <div className="relative">
            <input
              type={showPw ? "text" : "password"}
              required
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={loading || needsAdminKey}
              className="w-full px-4 py-2.5 pr-11 rounded-xl bg-black/20 border border-white/10 focus:outline-none focus:ring-2 focus:ring-cyan-500 text-sm disabled:opacity-60"
            />
            <button
              type="button"
              onClick={() => setShowPw((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 transition text-sm select-none"
              tabIndex={-1}
            >
              {showPw ? "🙈" : "👁️"}
            </button>
          </div>
          {needsAdminKey && (
            <div>
              <input
                type="password"
                required
                autoFocus
                placeholder="Admin secret key"
                value={adminKey}
                onChange={(e) => setAdminKey(e.target.value)}
                disabled={loading}
                className="w-full px-4 py-2.5 rounded-xl bg-black/20 border border-amber-500/40 focus:outline-none focus:ring-2 focus:ring-amber-500 text-sm disabled:opacity-60"
              />
              <p className="text-xs text-amber-400 mt-1.5">
                🔐 This admin account needs the secret key on top of your password.
              </p>
            </div>
          )}
          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-900 font-semibold text-sm transition disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {loading ? (
              <>
                <svg
                  className="animate-spin h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                >
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  />
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8v8z"
                  />
                </svg>
                Signing in…
              </>
            ) : needsAdminKey ? (
              "Verify & Sign In"
            ) : (
              "Sign In"
            )}
          </button>
          {needsAdminKey && (
            <button
              type="button"
              onClick={() => {
                setNeedsAdminKey(false);
                setAdminKey("");
              }}
              disabled={loading}
              className="w-full text-xs text-slate-400 hover:text-slate-200 transition"
            >
              ← Back
            </button>
          )}
        </form>

        <p className="text-center text-sm text-slate-400 mt-4">
          No account?{" "}
          {loading ? (
            <span className="text-slate-500 cursor-not-allowed">Register</span>
          ) : (
            <Link to="/register" className="text-cyan-400 hover:underline">
              Register
            </Link>
          )}
        </p>

        <div className="relative my-5">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-white/10" />
          </div>
          <div className="relative flex justify-center">
            <span className="px-3 text-xs text-slate-500 bg-slate-900">or</span>
          </div>
        </div>

        {guestConfig.guest_mode_enabled === false ? (
          <div className="text-xs text-center text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-2.5">
            🕶️ {guestConfig.guest_mode_message || "Guest mode is temporarily disabled by the admin. Please log in or create an account to continue."}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              enterGuest();
              navigate("/dashboard");
            }}
            className="w-full py-2.5 rounded-xl border border-white/10 hover:border-white/20 bg-white/5 hover:bg-white/10 text-slate-300 text-sm font-medium transition flex items-center justify-center gap-2"
          >
            👁 View as Guest
            <span className="text-xs text-slate-500 font-normal">
              — browse without signing in
            </span>
          </button>
        )}

        <p className="text-center text-xs text-slate-500 mt-4">
          📴 Offline or no account? Read what's saved on this device:{" "}
          <Link to="/grammar-words" className="text-cyan-400 hover:underline">Grammar &amp; English Rules</Link>
          {" · "}
          <Link to="/general-awareness" className="text-cyan-400 hover:underline">General Awareness</Link>
        </p>
      </motion.div>
      <div className="w-full mt-4">
        <Footer />
      </div>
    </div>
  );
}
