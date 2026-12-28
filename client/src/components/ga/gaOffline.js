// Offline / signed-out reading for General Awareness.
//
// Every GA read goes through `readThrough`: with a session and a network it
// asks the server and keeps the answer on the device (IndexedDB, "ga:" keys);
// without a session, or when the server can't be reached, it answers from the
// device instead. Lists the device never saw with those exact filters are
// answered from full copies of the PDFs / highlights / bookmarks / records
// lists, filtered here the way the server filters them. "Save for offline"
// (saveGaForOffline) downloads those full copies and every PDF file.

import api from "../../api/axios";
import { hasSession, isNetworkError, kvClearPrefix, kvCountPrefix, kvDel, kvGet, kvSet } from "../../utils/offlineStore";

const ALL = "ga:all:"; // full list copies, by path
const FILE = "ga:file:"; // PDF bytes, by pdf id
const FILE_META = "ga:filemeta:"; // what version of the PDF the bytes are
const SAVED_AT = "ga:savedAt";

/** An error the GA components show as-is through apiError(). */
export function offlineError(message) {
  const e = new Error(message);
  e.offlineMessage = message;
  return e;
}

function keyFor(path, params) {
  const p = Object.entries(params || {})
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join("&");
  return `ga:${path}${p ? `?${p}` : ""}`;
}

const online = () => typeof navigator === "undefined" || navigator.onLine !== false;

/** GET through the device copy. */
export async function readThrough(path, params, config) {
  if (hasSession() && online()) {
    try {
      const { data } = await api.get(path, { params, ...config });
      kvSet(keyFor(path, params), data);
      return data;
    } catch (err) {
      if (!isNetworkError(err)) throw err;
    }
  }
  return fromDevice(path, params);
}

/** Wraps a change: needs a session (and a network, which axios reports itself). */
export function needsSession(fn) {
  return (...args) => {
    if (!hasSession()) return Promise.reject(offlineError("Sign in to make changes — offline reading is read-only."));
    if (!online()) return Promise.reject(offlineError("You're offline — changes need an internet connection."));
    return fn(...args);
  };
}

async function fromDevice(path, params) {
  const exact = await kvGet(keyFor(path, params));
  if (exact !== undefined) return exact;

  const listPath = ["/ga/pdfs", "/ga/highlights", "/ga/bookmarks", "/ga/records", "/ga/ai/saved"].find((p) => p === path);
  if (listPath) {
    const all = await kvGet(ALL + listPath);
    if (all) return filterList(listPath, all, params || {});
  }

  const pdf = /^\/ga\/pdfs\/([^/]+)$/.exec(path);
  if (pdf) {
    const all = await kvGet(ALL + "/ga/pdfs");
    const hit = all?.items?.find((p) => p.id === pdf[1]);
    if (hit) return hit;
  }

  if (path === "/ga/stats") {
    const [pdfs, hls, bms] = await Promise.all([kvGet(ALL + "/ga/pdfs"), kvGet(ALL + "/ga/highlights"), kvGet(ALL + "/ga/bookmarks")]);
    if (pdfs) {
      const items = pdfs.items || [];
      return {
        monthly: items.filter((p) => p.type === "monthly").length,
        weekly: items.filter((p) => p.type === "weekly").length,
        topics: null,
        highlights: hls?.items?.length ?? 0,
        bookmarks: bms?.items?.length ?? 0,
        images: 0,
        processing: 0,
      };
    }
  }

  if (path === "/ga/search") {
    throw offlineError("Searching inside PDFs needs internet. Offline, use the Library and Highlights filters.");
  }
  throw offlineError(
    hasSession()
      ? "This hasn't been saved for offline reading yet — open it once online, or use “Save for offline”."
      : "Not saved on this device yet. Sign in online once and use “Save for offline”.",
  );
}

// ── Local filtering of full list copies ───────────────────────────────────────

function filterList(path, all, params) {
  const { skip = 0, limit = 50 } = params;
  let items = all.items || [];
  const terms = String(params.q || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length) {
    items = items.filter((it) => {
      const t = JSON.stringify(it).toLowerCase();
      return terms.every((x) => t.includes(x));
    });
  }
  for (const [k, raw] of Object.entries(params)) {
    if (raw === undefined || raw === null || raw === "" || ["q", "skip", "limit", "sort"].includes(k)) continue;
    const v = String(raw);
    if (k === "highlighted") items = items.filter((it) => (it.highlightCount ?? (it.highlightId ? 1 : 0)) > 0);
    else if (k === "bookmarked") items = items.filter((it) => (it.bookmarkCount ?? 0) > 0);
    else if (k === "source") { const set = new Set(v.split(",")); items = items.filter((it) => !("source" in it) || set.has(String(it.source))); }
    else if (k === "category") items = items.filter((it) => it.category === v || (Array.isArray(it.categories) && it.categories.includes(v)));
    else if (k === "exam" && path === "/ga/highlights") items = items.filter((it) => !Array.isArray(it.examRelevance) || it.examRelevance.includes(v));
    else if (k === "priority") items = items.filter((it) => !params.exam || it.priorities?.[params.exam] === v);
    else if (k === "from") items = items.filter((it) => !(it.endDate || it.date) || String(it.endDate || it.date) >= v.slice(0, 10));
    else if (k === "to") items = items.filter((it) => !(it.startDate || it.date) || String(it.startDate || it.date) <= v.slice(0, 10));
    else if (k !== "exam") items = items.filter((it) => !(k in it) || String(it[k]) === v);
  }
  const page = items.slice(Number(skip), Number(skip) + Number(limit));
  const out = { ...all.extras, items: page, total: items.length, hasMore: Number(skip) + page.length < items.length };
  if (path === "/ga/records") {
    const counts = {};
    for (const r of items) for (const c of r.categories?.length ? r.categories : [r.category || "Not categorised"]) counts[c] = (counts[c] || 0) + 1;
    out.categoryCounts = counts;
  }
  return out;
}

// ── Media ─────────────────────────────────────────────────────────────────────

const TOKEN_KEY = "ga:media-token";

/** The last media token, for building image URLs the service worker can answer offline. */
export const storedMediaToken = () => kvGet(TOKEN_KEY).then((t) => t || "offline");
export const storeMediaToken = (t) => kvSet(TOKEN_KEY, t);

/** An object URL for a PDF saved on this device, or null. Caller revokes it. */
export async function savedPdfUrl(id) {
  const blob = await kvGet(FILE + id);
  return blob instanceof Blob ? URL.createObjectURL(blob) : null;
}

// ── Save for offline ──────────────────────────────────────────────────────────

async function fetchAll(path, params, pageSize) {
  const items = [];
  let extras = {};
  for (let skip = 0; skip < 100000; skip += pageSize) {
    const { data } = await api.get(path, { params: { ...params, skip, limit: pageSize } });
    const { items: got = [], total, hasMore, ...rest } = data;
    if (skip === 0) extras = rest;
    items.push(...got);
    if (!hasMore || !got.length) break;
  }
  await kvSet(ALL + path, { items, extras });
  return items;
}

/**
 * Downloads the whole GA library to this device. onProgress({ step, done, total }).
 * Resolves to { pdfs, files, bytes }.
 */
export async function saveGaForOffline(onProgress, { fileUrl }) {
  if (!hasSession()) throw offlineError("Sign in to save your library for offline reading.");
  if (!online()) throw offlineError("You're offline — connect to save your library.");
  try { await navigator.storage?.persist?.(); } catch { /* best effort */ }

  const step = (s, done = 0, total = 0) => onProgress?.({ step: s, done, total });
  step("Library list");
  const pdfs = await fetchAll("/ga/pdfs", { sort: "latest" }, 200);
  step("Highlights");
  await fetchAll("/ga/highlights", {}, 500);
  step("Bookmarks");
  await fetchAll("/ga/bookmarks", {}, 500);
  step("News items");
  let exam = "ibps-po";
  try { exam = localStorage.getItem("ga.exam") || exam; } catch { /* ignore */ }
  await fetchAll("/ga/records", { exam, sort: "priority" }, 100);
  step("Saved AI answers");
  await fetchAll("/ga/ai/saved", {}, 100);
  await readThrough("/ga/stats");

  let files = 0;
  let bytes = 0;
  for (let i = 0; i < pdfs.length; i++) {
    const p = pdfs[i];
    step("PDFs", i, pdfs.length);
    await Promise.all([
      readThrough(`/ga/pdfs/${p.id}`),
      readThrough(`/ga/pdfs/${p.id}/pages`),
      readThrough(`/ga/pdfs/${p.id}/images`),
      readThrough("/ga/highlights", { pdfId: p.id, limit: 500 }),
      readThrough("/ga/bookmarks", { pdfId: p.id, limit: 500 }),
    ]).catch(() => {});
    const version = `${p.fileSize || ""}|${p.updatedAt || p.uploadedAt || ""}`;
    if ((await kvGet(FILE_META + p.id)) === version && (await kvGet(FILE + p.id))) { files++; continue; }
    try {
      const res = await fetch(await fileUrl(p.id));
      if (!res.ok) continue;
      const blob = await res.blob();
      await kvSet(FILE + p.id, blob);
      await kvSet(FILE_META + p.id, version);
      files++;
      bytes += blob.size;
    } catch { /* one failed file doesn't stop the rest */ }
  }
  step("PDFs", pdfs.length, pdfs.length);

  // Drop files of PDFs that were deleted since the last save.
  const keep = new Set(pdfs.map((p) => p.id));
  const old = (await kvGet("ga:fileIds")) || [];
  for (const id of old) if (!keep.has(id)) { await kvDel(FILE + id); await kvDel(FILE_META + id); }
  await kvSet("ga:fileIds", [...keep]);
  await kvSet(SAVED_AT, Date.now());
  return { pdfs: pdfs.length, files, bytes };
}

/** { savedAt, files } for the "Saved for offline" line, or null. */
export async function offlineInfo() {
  const savedAt = await kvGet(SAVED_AT);
  if (!savedAt) return null;
  return { savedAt, files: await kvCountPrefix(FILE) };
}

export async function clearGaOffline() {
  await kvClearPrefix("ga:");
}
