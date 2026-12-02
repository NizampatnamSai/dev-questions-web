// API calls for the General Awareness module, plus the download helpers.
//
// File/image URLs carry a short-lived, scope-limited media token (?t=) because
// <img src> and <a download> can't send the Authorization header. The token is
// fetched once and reused until shortly before it expires. Single-PDF
// downloads go through the browser's own download manager (works on mobile,
// never holds the file in JS memory); ZIPs are fetched with progress when
// small enough, and handed to the browser directly when large.

import api from "../../api/axios";

let tokenCache = null; // { token, exp }
let tokenPromise = null;

export async function mediaToken() {
  if (tokenCache && tokenCache.exp - Date.now() > 5 * 60 * 1000) return tokenCache.token;
  if (!tokenPromise) {
    tokenPromise = api.get("/ga/media-token").then(({ data }) => {
      tokenCache = { token: data.token, exp: new Date(data.expiresAt).getTime() };
      return data.token;
    }).finally(() => { tokenPromise = null; });
  }
  return tokenPromise;
}

function apiBase() {
  const b = api.defaults.baseURL || "/api";
  return b.endsWith("/") ? b.slice(0, -1) : b;
}

export async function pdfFileUrl(id, { download = false } = {}) {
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
export const ga = {
  stats: () => api.get("/ga/stats").then((r) => r.data),
  list: (params) => api.get("/ga/pdfs", { params }).then((r) => r.data),
  get: (id) => api.get(`/ga/pdfs/${id}`).then((r) => r.data),
  upload: (form, onUploadProgress) => api.post("/ga/pdfs", form, { onUploadProgress }).then((r) => r.data),
  edit: (id, body) => api.patch(`/ga/pdfs/${id}`, body).then((r) => r.data),
  replaceFile: (id, form, onUploadProgress) => api.put(`/ga/pdfs/${id}/file`, form, { onUploadProgress }).then((r) => r.data),
  reprocess: (id, mode = "ocr") => api.post(`/ga/pdfs/${id}/reprocess`, null, { params: { mode } }).then((r) => r.data),
  remove: (id) => api.delete(`/ga/pdfs/${id}`).then((r) => r.data),
  searchIn: (id, q) => api.get(`/ga/pdfs/${id}/search`, { params: { q } }).then((r) => r.data),
  images: (id) => api.get(`/ga/pdfs/${id}/images`).then((r) => r.data),
  records: (params) => api.get("/ga/records", { params }).then((r) => r.data),
  editRecord: (id, body) => api.patch(`/ga/records/${id}`, body).then((r) => r.data),
  highlightRecord: (id, body = {}) => api.post(`/ga/records/${id}/highlight`, body).then((r) => r.data),
  pages: (id) => api.get(`/ga/pdfs/${id}/pages`).then((r) => r.data),
  page: (id, n) => api.get(`/ga/pdfs/${id}/pages/${n}`).then((r) => r.data),
  search: (q, skip = 0) => api.get("/ga/search", { params: { q, skip } }).then((r) => r.data),
  highlights: (params) => api.get("/ga/highlights", { params }).then((r) => r.data),
  addHighlight: (body) => api.post("/ga/highlights", body).then((r) => r.data),
  editHighlight: (id, body) => api.patch(`/ga/highlights/${id}`, body).then((r) => r.data),
  removeHighlight: (id) => api.delete(`/ga/highlights/${id}`).then((r) => r.data),
  bookmarks: (params) => api.get("/ga/bookmarks", { params }).then((r) => r.data),
  addBookmark: (body) => api.post("/ga/bookmarks", body).then((r) => r.data),
  editBookmark: (id, body) => api.patch(`/ga/bookmarks/${id}`, body).then((r) => r.data),
  removeBookmark: (id) => api.delete(`/ga/bookmarks/${id}`).then((r) => r.data),
  ask: (body) => api.post("/ga/ai/ask", body).then((r) => r.data),
  mcq: (body) => api.post("/ga/ai/mcq", body, { timeout: 120000 }).then((r) => r.data),
  saved: (params) => api.get("/ga/ai/saved", { params }).then((r) => r.data),
  save: (body) => api.post("/ga/ai/saved", body).then((r) => r.data),
  removeSaved: (id) => api.delete(`/ga/ai/saved/${id}`).then((r) => r.data),
};
