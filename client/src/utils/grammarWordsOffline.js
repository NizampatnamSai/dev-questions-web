// An on-device copy of the user's Grammar Words, so the list can be searched
// and read offline and without a session. Refreshed from the server when the
// page opens signed-in and online, and after every add / edit / delete there.
// Search, sort, paging and the stats mirror routers/grammar_words.py.

import api from "../api/axios";
import { hasSession, kvGet, kvSet } from "./offlineStore";

const KEY = "gw:words";
const PAGE = 100; // the server's max page size
const FRESH_MS = 10 * 60 * 1000;

/** @returns {Promise<{ savedAt: number, items: object[] } | null>} */
export async function getWordsCopy() {
  const c = await kvGet(KEY);
  return c && Array.isArray(c.items) ? c : null;
}

let running = null;

/**
 * Downloads every word into the copy. Skips when the copy is under 10 minutes
 * old unless `force`. Resolves to the copy, or null when it could not run.
 */
export function refreshWordsCopy({ force = false } = {}) {
  if (!hasSession() || navigator.onLine === false) return Promise.resolve(null);
  if (running) return running;
  running = (async () => {
    try {
      if (!force) {
        const c = await getWordsCopy();
        if (c && Date.now() - c.savedAt < FRESH_MS) return c;
      }
      const items = [];
      for (let page = 1; page <= 500; page++) {
        const { data } = await api.get("/grammar-words", { params: { sort: "newest", page, limit: PAGE } });
        items.push(...data.items);
        if (page >= data.pages) break;
      }
      const copy = { savedAt: Date.now(), items };
      await kvSet(KEY, copy);
      return copy;
    } catch {
      return null; // keep the previous copy
    } finally {
      running = null;
    }
  })();
  return running;
}

// ── Local equivalents of the list + stats endpoints ──────────────────────────

const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

function searchText(w) {
  return norm([w.word, w.meaning, w.example, (w.synonyms || []).join(" "), (w.antonyms || []).join(" ")].join(" ␟ "));
}

const SORTS = {
  newest: (a, b) => cmp(b.dateAdded, a.dateAdded) || cmp(b.createdAt, a.createdAt),
  oldest: (a, b) => cmp(a.dateAdded, b.dateAdded) || cmp(a.createdAt, b.createdAt),
  az: (a, b) => cmp(norm(a.word), norm(b.word)),
  za: (a, b) => cmp(norm(b.word), norm(a.word)),
};

function cmp(a, b) {
  const x = a ?? "";
  const y = b ?? "";
  return x < y ? -1 : x > y ? 1 : 0;
}

/** Same response shape as GET /grammar-words. */
export function queryWords(items, { q = "", sort = "newest", page = 1, limit = 20 } = {}) {
  const terms = norm(q).split(" ").filter(Boolean).slice(0, 10);
  let list = items;
  if (terms.length) {
    list = items.filter((w) => {
      const t = searchText(w);
      return terms.every((term) => t.includes(term));
    });
  }
  const phrase = terms.join(" ");
  const score = (w) => {
    if (!phrase) return 0;
    const k = norm(w.word);
    return k === phrase ? 3 : k.startsWith(phrase) ? 2 : k.includes(phrase) ? 1 : 0;
  };
  const sorted = [...list].sort((a, b) => score(b) - score(a) || SORTS[sort](a, b));
  const total = sorted.length;
  const pages = Math.max(1, Math.ceil(total / limit));
  return { items: sorted.slice((page - 1) * limit, page * limit), total, page, limit, pages };
}

function istDay(d = new Date()) {
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); // YYYY-MM-DD
}

/** Same shape as GET /grammar-words/stats (IST days, weeks start Monday). */
export function wordStats(items) {
  const today = istDay();
  const [y, m, d] = today.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const weekday = (dt.getUTCDay() + 6) % 7; // Monday = 0
  const weekStart = new Date(dt.getTime() - weekday * 86400000).toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;
  let t = 0, w = 0, mo = 0;
  for (const it of items) {
    const a = it.dateAdded || "";
    if (a === today) t++;
    if (a >= weekStart) w++;
    if (a >= monthStart) mo++;
  }
  return { total: items.length, today: t, week: w, month: mo, weekStart, monthStart, todayDate: today };
}
