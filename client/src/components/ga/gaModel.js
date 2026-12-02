// Constants and pure helpers for the General Awareness (Current Affairs)
// module. Labels and period math mirror server/utils/ga_naming.py — keep the
// two in step.

export const SOURCES = ["Adda247", "Oliveboard", "Unicorn", "Other"];
export const TYPES = [
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
];
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const CATEGORIES = ["Banking", "Economy", "Appointments", "Awards", "Schemes", "Sports", "International", "National", "States", "Defence", "Science & Tech", "Reports & Indices", "Days & Events", "Obituaries", "Static GK", "Other"];

// Highlight colours. `overlay` is drawn over the PDF canvas with
// mix-blend-multiply so the text underneath stays readable.
export const COLORS = {
  yellow: { label: "Yellow", overlay: "rgba(250, 204, 21, 0.42)", dot: "bg-yellow-400", chip: "bg-yellow-100 text-yellow-900 dark:bg-yellow-900/40 dark:text-yellow-200", bar: "border-yellow-400" },
  green: { label: "Green", overlay: "rgba(74, 222, 128, 0.40)", dot: "bg-green-400", chip: "bg-green-100 text-green-900 dark:bg-green-900/40 dark:text-green-200", bar: "border-green-400" },
  blue: { label: "Blue", overlay: "rgba(96, 165, 250, 0.38)", dot: "bg-blue-400", chip: "bg-blue-100 text-blue-900 dark:bg-blue-900/40 dark:text-blue-200", bar: "border-blue-400" },
  pink: { label: "Pink", overlay: "rgba(244, 114, 182, 0.38)", dot: "bg-pink-400", chip: "bg-pink-100 text-pink-900 dark:bg-pink-900/40 dark:text-pink-200", bar: "border-pink-400" },
  orange: { label: "Orange", overlay: "rgba(251, 146, 60, 0.40)", dot: "bg-orange-400", chip: "bg-orange-100 text-orange-900 dark:bg-orange-900/40 dark:text-orange-200", bar: "border-orange-400" },
};
export const COLOR_IDS = Object.keys(COLORS);

export const EXAMS = [
  { id: "ibps-po", name: "IBPS PO" },
  { id: "sbi-po", name: "SBI PO" },
  { id: "ibps-clerk", name: "IBPS Clerk" },
  { id: "sbi-clerk", name: "SBI Clerk" },
  { id: "ibps-rrb-po", name: "IBPS RRB PO" },
  { id: "rbi-grade-b", name: "RBI Grade B" },
  { id: "rbi-assistant", name: "RBI Assistant" },
  { id: "nabard-grade-a", name: "NABARD Grade A" },
  { id: "other", name: "Other" },
];
export const examName = (id) => EXAMS.find((e) => e.id === id)?.name || id;

export const sourceLabel = (p) => (p?.source === "Other" && p?.sourceName ? p.sourceName : p?.source || "");

const pad = (n) => String(n).padStart(2, "0");
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseIso = (s) => {
  if (!s) return null;
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
};
export const daysInMonth = (y, m) => new Date(y, m, 0).getDate();

/** Month holding most days of the range (29 Oct–4 Nov → November). */
export function majorityMonth(start, end) {
  const counts = new Map();
  const d = new Date(start);
  for (let i = 0; d <= end && i < 62; i++) {
    const k = `${d.getFullYear()}-${d.getMonth() + 1}`;
    counts.set(k, (counts.get(k) || 0) + 1);
    d.setDate(d.getDate() + 1);
  }
  const first = `${start.getFullYear()}-${start.getMonth() + 1}`;
  let best = first;
  for (const [k, v] of counts) if (v > (counts.get(best) || 0)) best = k;
  const [y, m] = best.split("-").map(Number);
  return { year: y, month: m };
}

export function fmtRange(startIso, endIso) {
  const s = parseIso(startIso), e = parseIso(endIso);
  if (!s || !e) return "";
  const mo = (d) => MONTHS[d.getMonth()].slice(0, 3);
  if (s.getFullYear() === e.getFullYear() && s.getMonth() === e.getMonth()) return `${mo(s)} ${s.getDate()}–${e.getDate()}`;
  return `${mo(s)} ${s.getDate()} – ${mo(e)} ${e.getDate()}`;
}

export const monthKey = (year, month) => `${year}-${pad(month)}`;
export const monthLabel = (year, month) => `${MONTHS[month - 1]} ${year}`;

export function weekLabel(p) {
  return `Week ${p.week || 1} (${fmtRange(p.startDate, p.endDate)})`;
}

export function periodText(p) {
  return p.type === "monthly" ? monthLabel(p.year, p.month) : `${weekLabel(p)}, ${MONTHS[p.month - 1]} ${p.year}`;
}

export function fmtBytes(n) {
  if (!n && n !== 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Library hierarchy: Year → Month → { monthly PDFs, weeks → PDFs }.
 * Months are ordered by the chosen sort (latest first by default); inside a
 * month the monthly compilations come first, then weeks in calendar order.
 * Several sources for the same week are grouped under one week row.
 */
export function groupLibrary(items, sort = "latest") {
  const months = new Map();
  for (const p of items) {
    const k = monthKey(p.year, p.month);
    if (!months.has(k)) months.set(k, { key: k, year: p.year, month: p.month, monthly: [], weeks: new Map(), all: [] });
    const g = months.get(k);
    g.all.push(p);
    if (p.type === "monthly") g.monthly.push(p);
    else {
      const wk = `${p.week || 1}`;
      if (!g.weeks.has(wk)) g.weeks.set(wk, { key: `${k}-w${wk}`, week: p.week || 1, items: [] });
      g.weeks.get(wk).items.push(p);
    }
  }
  const list = [...months.values()].map((g) => {
    const weeks = [...g.weeks.values()].sort((a, b) => a.week - b.week);
    for (const w of weeks) {
      w.items.sort((a, b) => a.startDate.localeCompare(b.startDate) || sourceLabel(a).localeCompare(sourceLabel(b)));
      const starts = w.items.map((i) => i.startDate).sort();
      const ends = w.items.map((i) => i.endDate).sort();
      w.label = `Week ${w.week} (${fmtRange(starts[0], ends[ends.length - 1])})`;
    }
    return { ...g, weeks };
  });
  if (sort === "oldest") list.sort((a, b) => a.key.localeCompare(b.key));
  else if (sort === "latest") list.sort((a, b) => b.key.localeCompare(a.key));
  // "source" / "alpha" keep the server's order of first appearance.
  return list;
}

export const isProcessing = (p) => p && (p.extractedTextStatus === "pending" || p.extractedTextStatus === "processing");

export const STATUS_META = {
  pending: { label: "Queued", cls: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300" },
  processing: { label: "Extracting text…", cls: "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300" },
  done: { label: "Searchable", cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300" },
  no_text: { label: "Scanned — no text", cls: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300" },
  failed: { label: "Extraction failed", cls: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300" },
};

export function apiError(err, fallback = "Something went wrong — try again.") {
  const s = err?.response?.status;
  const d = err?.response?.data?.detail;
  if (typeof d === "string") return d;
  if (d?.message) return d.message;
  if (Array.isArray(d) && d[0]?.msg) return d[0].msg.replace(/^Value error, /, "");
  if (s === 401) return "Your session expired — sign in again.";
  if (s === 413) return "That file is too large.";
  if (!err?.response) return "Network error — check your connection.";
  return fallback;
}
