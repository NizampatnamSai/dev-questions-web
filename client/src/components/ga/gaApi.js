// API calls for the General Awareness module, plus the download helpers.
//
// File/image URLs carry a short-lived, scope-limited media token (?t=) because
// <img src> and <a download> can't send the Authorization header. The token is
// fetched once and reused until shortly before it expires. Single-PDF
// downloads go through the browser's own download manager (works on mobile,
// never holds the file in JS memory); ZIPs are fetched with progress when
// small enough, and handed to the browser directly when large.

import api from "../../api/axios";
import { hasSession } from "../../utils/offlineStore";
import { needsSession, readThrough, savedPdfUrl, storeMediaToken, storedMediaToken } from "./gaOffline";

let tokenCache = null; // { token, exp }
let tokenPromise = null;

export async function mediaToken() {
  if (tokenCache && tokenCache.exp - Date.now() > 5 * 60 * 1000) return tokenCache.token;
  // Offline or signed out: any token string works — the service worker
  // answers media URLs from its cache, which ignores the token.
  if (!hasSession() || navigator.onLine === false) return storedMediaToken();
  if (!tokenPromise) {
    tokenPromise = api.get("/ga/media-token").then(({ data }) => {
      tokenCache = { token: data.token, exp: new Date(data.expiresAt).getTime() };
      storeMediaToken(data.token);
      return data.token;
    }).catch(() => storedMediaToken()).finally(() => { tokenPromise = null; });
  }
  return tokenPromise;
}

function apiBase() {
  const b = api.defaults.baseURL || "/api";
  return b.endsWith("/") ? b.slice(0, -1) : b;
}

/** The PDF's URL on the server, for fetching it to save offline. */
export async function serverPdfUrl(id) {
  const t = await mediaToken();
  return `${apiBase()}/ga/pdfs/${id}/file?t=${encodeURIComponent(t)}`;
}

export async function pdfFileUrl(id, { download = false } = {}) {
  // A PDF saved on this device opens from there when there's no session or network.
  if (!hasSession() || navigator.onLine === false) {
    const local = await savedPdfUrl(id);
    if (local) return local;
  }
  const t = await mediaToken();
  return `${apiBase()}/ga/pdfs/${id}/file?t=${encodeURIComponent(t)}${download ? "&dl=1" : ""}`;
}

export async function imageUrl(id) {
  const t = await mediaToken();
  return `${apiBase()}/ga/images/${id}?t=${encodeURIComponent(t)}`;
}

/** Sync variant for <img> lists once the token is known. */
export function imageUrlWith(token, id) {
  return `${apiBase()}/ga/images/${id}?t=${encodeURIComponent(token)}`;
}

export const recordImageWith = (token, id) => `${apiBase()}/ga/records/${id}/image?t=${encodeURIComponent(token)}`;
export const pageThumbWith = (token, pdfId, n) => `${apiBase()}/ga/pdfs/${pdfId}/pages/${n}/thumb?t=${encodeURIComponent(token)}`;
export const pageImageWith = (token, pdfId, n) => `${apiBase()}/ga/pdfs/${pdfId}/pages/${n}/image?t=${encodeURIComponent(token)}`;

function clickLink(href, filename) {
  const a = document.createElement("a");
  a.href = href;
  if (filename) a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function downloadPdf(pdf) {
  clickLink(await pdfFileUrl(pdf.id, { download: true }), pdf.downloadName);
}

const ZIP_IN_APP_LIMIT = 150 * 1024 * 1024;

/**
 * Downloads several PDFs as one ZIP. onProgress({ phase, loaded, total }).
 * phase: "preparing" (server is building the ZIP) → "downloading" → "done".
 */
export async function downloadZip(pdfs, name, onProgress) {
  const ids = pdfs.map((p) => p.id).join(",");
  const totalBytes = pdfs.reduce((n, p) => n + (p.fileSize || 0), 0);
  const safe = (name || "current-affairs").replace(/[^A-Za-z0-9._-]+/g, "-");
  if (totalBytes > ZIP_IN_APP_LIMIT) {
    // Large: let the browser stream it to disk with its own progress bar.
    const t = await mediaToken();
    clickLink(`${apiBase()}/ga/zip?t=${encodeURIComponent(t)}&ids=${ids}&name=${encodeURIComponent(safe)}`, `${safe}.zip`);
    onProgress?.({ phase: "handed-off", loaded: 0, total: totalBytes });
    return;
  }
  onProgress?.({ phase: "preparing", loaded: 0, total: totalBytes });
  const res = await api.get("/ga/zip", {
    params: { ids, name: safe },
    responseType: "blob",
    onDownloadProgress: (e) => onProgress?.({ phase: "downloading", loaded: e.loaded, total: e.total || totalBytes }),
  });
  const url = URL.createObjectURL(res.data);
  clickLink(url, `${safe}.zip`);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  onProgress?.({ phase: "done", loaded: totalBytes, total: totalBytes });
}

// Thin wrappers — keep components free of URL strings.
// Reads go through the device copy (gaOffline.readThrough) so they also work
// offline and signed out; changes need a session and a connection.
const w = needsSession;
export const ga = {
  stats: () => readThrough("/ga/stats"),
  list: (params) => readThrough("/ga/pdfs", params),
  get: (id) => readThrough(`/ga/pdfs/${id}`),
  upload: w((form, onUploadProgress) => api.post("/ga/pdfs", form, { onUploadProgress }).then((r) => r.data)),
  edit: w((id, body) => api.patch(`/ga/pdfs/${id}`, body).then((r) => r.data)),
  replaceFile: w((id, form, onUploadProgress) => api.put(`/ga/pdfs/${id}/file`, form, { onUploadProgress }).then((r) => r.data)),
  reprocess: w((id, mode = "ocr") => api.post(`/ga/pdfs/${id}/reprocess`, null, { params: { mode } }).then((r) => r.data)),
  remove: w((id) => api.delete(`/ga/pdfs/${id}`).then((r) => r.data)),
  searchIn: (id, q) => readThrough(`/ga/pdfs/${id}/search`, { q }),
  images: (id) => readThrough(`/ga/pdfs/${id}/images`),
  records: (params) => readThrough("/ga/records", params),
  editRecord: w((id, body) => api.patch(`/ga/records/${id}`, body).then((r) => r.data)),
  highlightRecord: w((id, body = {}) => api.post(`/ga/records/${id}/highlight`, body).then((r) => r.data)),
  pages: (id) => readThrough(`/ga/pdfs/${id}/pages`),
  page: (id, n) => readThrough(`/ga/pdfs/${id}/pages/${n}`),
  search: (q, skip = 0) => readThrough("/ga/search", { q, skip }),
  highlights: (params) => readThrough("/ga/highlights", params),
  addHighlight: w((body) => api.post("/ga/highlights", body).then((r) => r.data)),
  editHighlight: w((id, body) => api.patch(`/ga/highlights/${id}`, body).then((r) => r.data)),
  removeHighlight: w((id) => api.delete(`/ga/highlights/${id}`).then((r) => r.data)),
  bookmarks: (params) => readThrough("/ga/bookmarks", params),
  addBookmark: w((body) => api.post("/ga/bookmarks", body).then((r) => r.data)),
  editBookmark: w((id, body) => api.patch(`/ga/bookmarks/${id}`, body).then((r) => r.data)),
  removeBookmark: w((id) => api.delete(`/ga/bookmarks/${id}`).then((r) => r.data)),
  ask: w((body) => api.post("/ga/ai/ask", body).then((r) => r.data)),
  mcq: w((body) => api.post("/ga/ai/mcq", body, { timeout: 120000 }).then((r) => r.data)),
  saved: (params) => readThrough("/ga/ai/saved", params),
  save: w((body) => api.post("/ga/ai/saved", body).then((r) => r.data)),
  removeSaved: w((id) => api.delete(`/ga/ai/saved/${id}`).then((r) => r.data)),
};
