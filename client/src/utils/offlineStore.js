// A tiny key-value store on IndexedDB for data that must be readable offline
// and without a session: English Rules notes, the copy of the Grammar Words
// list and the General Awareness copy. IndexedDB, not localStorage, because a
// vocabulary or a GA library can be several MB, past localStorage's ~5 MB cap.
//
// Keys are namespaced strings ("notes:list", "gw:words", "ga:…").
// Every call resolves; on a browser without IndexedDB (or in private mode
// where it is blocked) reads give `undefined` and writes are dropped.

const DB_NAME = "devquiz-offline";
const STORE = "kv";

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function run(mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve) => {
        if (!db) return resolve(undefined);
        try {
          const tx = db.transaction(STORE, mode);
          const req = fn(tx.objectStore(STORE));
          tx.oncomplete = () => resolve(req?.result);
          tx.onerror = () => resolve(undefined);
          tx.onabort = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      }),
  );
}

export const kvGet = (key) => run("readonly", (s) => s.get(key));
export const kvSet = (key, value) => run("readwrite", (s) => s.put(value, key));
export const kvDel = (key) => run("readwrite", (s) => s.delete(key));

/** Deletes every key that starts with `prefix`. */
export function kvClearPrefix(prefix) {
  const range = IDBKeyRange.bound(prefix, prefix + "\uffff");
  return run("readwrite", (s) => s.delete(range));
}

/** Number of keys that start with `prefix`. */
export function kvCountPrefix(prefix) {
  const range = IDBKeyRange.bound(prefix, prefix + "\uffff");
  return run("readonly", (s) => s.count(range)).then((n) => n || 0);
}

// ── Session helpers shared by the offline-capable pages ──────────────────────

/** True when a signed-in session token is stored (guests have none). */
export function hasSession() {
  try {
    return !!localStorage.getItem("devquiz_token");
  } catch {
    return false;
  }
}

/** A request that never reached the server (offline, DNS, CORS, timeout). */
export function isNetworkError(err) {
  return !!err && !err.response && err.code !== "ERR_CANCELED";
}

/**
 * The account whose data is cached on this device. When a different account
 * signs in, the previous account's GA and words copies are wiped so they are
 * not shown under the new login (the previous account's notes are on the
 * server already, except edits it made offline and never synced). Notes made
 * before any account signed in on this device have no owner yet: they are
 * adopted by whoever signs in first.
 */
const OWNER_KEY = "owner";

export async function claimOfflineData(userId) {
  if (!userId) return;
  const owner = await kvGet(OWNER_KEY);
  if (owner && owner !== userId) {
    await Promise.all([kvClearPrefix("ga:"), kvClearPrefix("gw:"), kvClearPrefix("notes:")]);
    // In-memory copies (the notes store) reload from the now-empty store.
    window.dispatchEvent(new Event("devquiz-offline-reset"));
  }
  if (owner !== userId) await kvSet(OWNER_KEY, userId);
}

export const offlineOwner = () => kvGet(OWNER_KEY);
