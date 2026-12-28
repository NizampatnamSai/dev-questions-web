import { useSyncExternalStore } from "react";

// Shared copy of GET /admin/app-config/public. App.jsx already fetches it on
// every navigation and on a 30s poll — it pushes the result in here so
// Sidebar, GlobalSearch and page gates can read the same flags without each
// running their own fetch/poll. null until the first response arrives.
// The last answer is kept in localStorage so gates that wait for it (e.g. the
// IBPS PO page) still open offline instead of rendering nothing.
const STORE_KEY = "devquiz_public_config";
let current = (() => {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || null; } catch { return null; }
})();
const listeners = new Set();

export function setPublicAppConfig(config) {
  current = config;
  try { localStorage.setItem(STORE_KEY, JSON.stringify(config)); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export default function usePublicAppConfig() {
  return useSyncExternalStore(subscribe, () => current);
}
