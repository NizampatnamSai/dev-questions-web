// English Rules notes: stored on the device first (IndexedDB), so they can be
// read and edited offline and without signing in, and synced to the account
// through POST /grammar-notes/sync whenever a session exists and the device
// is online. Each note: { id, title, text, highlights, createdAt, updatedAt,
// deleted }. A deletion is kept as a tombstone so it reaches other devices.
//
// Merge rule (here and on the server): for each id, the copy with the newer
// updatedAt wins.

import api from "../api/axios";
import { hasSession, isNetworkError, kvGet, kvSet } from "./offlineStore";

const KEY = "notes:list";
const TOMBSTONE_MS = 60 * 24 * 60 * 60 * 1000;

let cache = null; // every note, tombstones included
let status = { state: "idle", at: null, message: "" }; // idle | syncing | synced | offline | local | error
const listeners = new Set();

function emit() {
  listeners.forEach((l) => l());
}

export function subscribeNotes(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const syncStatus = () => status;

function setStatus(s) {
  status = { ...status, ...s };
  emit();
}

async function all() {
  if (cache) return cache;
  const saved = await kvGet(KEY);
  cache = Array.isArray(saved) ? saved : [];
  return cache;
}

async function persist(list) {
  const cutoff = Date.now() - TOMBSTONE_MS;
  cache = list.filter((n) => !(n.deleted && n.updatedAt < cutoff));
  await kvSet(KEY, cache);
  emit();
}

/** Visible notes, newest first. */
export async function listNotes() {
  return (await all()).filter((n) => !n.deleted).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function newId() {
  if (crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Creates or updates a note; returns the saved note. */
export async function saveNote(note) {
  const list = [...(await all())];
  const t = Date.now();
  const i = list.findIndex((n) => n.id === note.id);
  const saved = {
    id: note.id || newId(),
    title: note.title ?? "",
    text: note.text ?? "",
    highlights: note.highlights ?? [],
    createdAt: (i >= 0 && list[i].createdAt) || note.createdAt || t,
    // Strictly increasing, so two quick edits in the same millisecond still order.
    updatedAt: Math.max(t, (i >= 0 ? list[i].updatedAt : 0) + 1),
    deleted: false,
  };
  if (i >= 0) list[i] = saved;
  else list.push(saved);
  await persist(list);
  scheduleSync();
  return saved;
}

export async function deleteNote(id) {
  const list = [...(await all())];
  const i = list.findIndex((n) => n.id === id);
  if (i < 0) return;
  list[i] = { id, title: "", text: "", highlights: [], createdAt: list[i].createdAt, updatedAt: Math.max(Date.now(), list[i].updatedAt + 1), deleted: true };
  await persist(list);
  scheduleSync();
}

function merge(local, remote) {
  const byId = new Map(local.map((n) => [n.id, n]));
  for (const r of remote) {
    const l = byId.get(r.id);
    if (!l || r.updatedAt > l.updatedAt) byId.set(r.id, r);
  }
  return [...byId.values()];
}

let timer = null;
let running = null;

export function scheduleSync(delay = 1200) {
  clearTimeout(timer);
  timer = setTimeout(() => { syncNotes(); }, delay);
}

/** Pushes local notes and pulls the account's notes. Safe to call any time. */
export function syncNotes() {
  if (running) return running;
  if (!hasSession()) {
    setStatus({ state: "local", message: "Saved on this device. Sign in to sync to your account." });
    return Promise.resolve();
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    setStatus({ state: "offline", message: "Offline — saved on this device, will sync when you're back online." });
    return Promise.resolve();
  }
  running = (async () => {
    setStatus({ state: "syncing", message: "Syncing…" });
    try {
      const sent = await all();
      const { data } = await api.post("/grammar-notes/sync", { notes: sent });
      // Merge with what is stored NOW, so an edit made while the request was
      // in flight is not overwritten by the server's older copy.
      await persist(merge(await all(), data.notes || []));
      setStatus({ state: "synced", at: Date.now(), message: "Synced to your account" });
    } catch (err) {
      if (isNetworkError(err)) {
        setStatus({ state: "offline", message: "Offline — saved on this device, will sync when you're back online." });
      } else if (err?.response?.status === 404) {
        // The deployed backend doesn't have the sync route yet.
        setStatus({ state: "local", message: "Saved on this device. Account sync isn't available on the server yet." });
      } else {
        const d = err?.response?.data?.detail;
        setStatus({ state: "error", message: typeof d === "string" ? d : "Couldn't sync — your notes are safe on this device." });
      }
    } finally {
      running = null;
    }
  })();
  return running;
}

if (typeof window !== "undefined") {
  window.addEventListener("online", () => scheduleSync(300));
  window.addEventListener("devquiz-offline-reset", () => { cache = null; emit(); });
}
