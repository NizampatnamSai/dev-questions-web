// Turns pasted English-rule notes into blocks for the reading view, e.g.
//
//   * Prefer / Senior / Prior: Always take "to", never "than".
//   	• Wrong: Legacy systems are inferior than cloud architecture.
//   	• Right: Legacy systems are inferior to cloud architecture.
//
// Every piece of text keeps its character offset in the raw note, so a
// highlight the reader makes (stored as raw-text offsets) lands on the same
// characters however the note is laid out on screen.

// A bullet: *, -, •, ◦, ▪, ‣, ·, –, or a number/letter like "1." "a)".
const BULLET_RE = /^(\s*)([*\-•◦▪‣·–]|\d{1,3}[.)]|[a-zA-Z][.)])\s+/;
const HEADING_RE = /^(\s*)(#{1,3})\s+/;
// "Label: rest" — a short label ("Comprise vs. Consist", "Wrong") followed by
// a colon and a space, so times like "10:30" are not split.
const LABEL_RE = /^([^:!?\n]{1,80}?):\s+/;

const WRONG = /^(wrong|incorrect|avoid|don'?t|do not|error|❌|✗|x)$/i;
const RIGHT = /^(right|correct|use|do|✅|✓|✔)$/i;
const EXAMPLE = /^(e\.?g\.?|example|examples|eg|ex|note|tip|remember|trick|exception|exceptions|usage|meaning)$/i;

/**
 * @typedef {{ text: string, start: number }} Span   text + its offset in the raw note
 * @typedef {{
 *   kind: "rule" | "item" | "heading" | "para",
 *   depth: number,              // 0 top level, 1+ nested
 *   tone: "wrong" | "right" | "info" | null,
 *   label: Span | null,         // "Prefer / Senior …" or "Wrong"
 *   body: Span | null,          // the text after the label
 *   line: number,
 * }} Block
 */

/** @returns {Block[]} */
export function parseRules(raw) {
  const text = String(raw ?? "");
  const blocks = [];
  let offset = 0;
  const lines = text.split("\n");

  lines.forEach((line, i) => {
    const lineStart = offset;
    offset += line.length + 1;
    if (!line.trim()) return;

    let kind = "para";
    let depth = 0;
    let contentStart = 0;

    const h = HEADING_RE.exec(line);
    const b = !h && BULLET_RE.exec(line);
    if (h) {
      kind = "heading";
      contentStart = h[0].length;
    } else if (b) {
      const indent = b[1].replace(/\t/g, "    ").length;
      const sym = b[2];
      // A tab/space indent or a sub-bullet symbol nests the line under the rule above.
      depth = indent >= 2 || /[•◦▪‣·–]/.test(sym) ? 1 + Math.floor(indent / 8) : 0;
      kind = depth === 0 ? "rule" : "item";
      contentStart = b[0].length;
    } else {
      const lead = line.length - line.trimStart().length;
      contentStart = lead;
      if (lead >= 2 && blocks.length) {
        kind = "item";
        depth = 1;
      }
    }

    const content = line.slice(contentStart).replace(/\s+$/, "");
    const start = lineStart + contentStart;
    let label = null;
    let body = { text: content, start };
    let tone = null;

    const m = kind !== "heading" ? LABEL_RE.exec(content) : null;
    if (m && m[1].trim() && content.length > m[0].length) {
      const name = m[1].trim();
      label = { text: m[1], start };
      body = { text: content.slice(m[0].length), start: start + m[0].length };
      if (WRONG.test(name)) tone = "wrong";
      else if (RIGHT.test(name)) tone = "right";
      else if (EXAMPLE.test(name)) tone = "info";
    } else {
      // "❌ He is senior than me" / "✅ He is senior to me" without a label.
      if (/^(❌|✗)/.test(content)) tone = "wrong";
      else if (/^(✅|✓|✔)/.test(content)) tone = "right";
    }

    blocks.push({ kind, depth, tone, label, body, line: i });
  });

  return blocks;
}

/** Groups blocks into cards: each top-level rule (or heading) with the items under it. */
export function groupRules(blocks) {
  const groups = [];
  let cur = null;
  for (const b of blocks) {
    if (b.kind === "rule" || b.kind === "heading" || !cur) {
      cur = { head: b, items: [] };
      groups.push(cur);
    } else {
      cur.items.push(b);
    }
  }
  return groups;
}

/** Number of rule cards in a note — shown in the notes list. */
export function countRules(raw) {
  return parseRules(raw).filter((b) => b.kind === "rule").length;
}

/** First non-empty line, without its bullet, as a fallback title. */
export function guessTitle(raw) {
  const first = String(raw ?? "").split("\n").find((l) => l.trim()) || "";
  const clean = first.replace(BULLET_RE, "").replace(HEADING_RE, "").trim();
  const label = LABEL_RE.exec(clean);
  const t = (label ? label[1] : clean).trim();
  return t.length > 60 ? `${t.slice(0, 57)}…` : t || "Untitled notes";
}

// ── Highlights: [{ start, end, color }] in raw-text offsets ──────────────────

/** Adds a highlight, replacing whatever overlapped it. */
export function addHighlight(list, start, end, color) {
  if (end <= start) return list;
  const out = [];
  for (const h of list) {
    if (h.end <= start || h.start >= end) out.push(h);
    else {
      if (h.start < start) out.push({ ...h, end: start });
      if (h.end > end) out.push({ ...h, start: end });
    }
  }
  out.push({ start, end, color });
  return out.sort((a, b) => a.start - b.start);
}

/** Removes highlighting from [start, end). */
export function removeHighlight(list, start, end) {
  return addHighlight(list, start, end, null).filter((h) => h.color);
}

/**
 * After the note text is edited, moves each highlight to where its text now
 * is: the occurrence nearest its old position. Highlights whose text no longer
 * exists are dropped.
 */
export function remapHighlights(oldText, newText, list) {
  if (oldText === newText) return list;
  const out = [];
  for (const h of list) {
    const snippet = oldText.slice(h.start, h.end);
    if (!snippet.trim()) continue;
    let best = -1;
    let from = 0;
    for (;;) {
      const at = newText.indexOf(snippet, from);
      if (at < 0) break;
      if (best < 0 || Math.abs(at - h.start) < Math.abs(best - h.start)) best = at;
      from = at + 1;
    }
    if (best >= 0) out.push({ ...h, start: best, end: best + snippet.length });
  }
  return out.sort((a, b) => a.start - b.start);
}

/**
 * Splits the span [start, start+text.length) into pieces at every highlight
 * and mark boundary, so each piece renders as one element with its raw offset.
 * `marks` are extra styled ranges: { start, end, type } where type is
 * "match" (search hit), "quote" ("to") or "fix" / "error" (the words that
 * differ between a Wrong line and the Right line under it).
 * @returns {{ text: string, start: number, color: string|null, types: string[] }[]}
 */
export function sliceSpan(span, highlights, marks = []) {
  const s = span.start;
  const e = span.start + span.text.length;
  const cuts = new Set([s, e]);
  const cut = (r) => {
    if (r.end > s && r.start < e) {
      cuts.add(Math.max(r.start, s));
      cuts.add(Math.min(r.end, e));
    }
  };
  highlights.forEach(cut);
  marks.forEach(cut);
  const points = [...cuts].sort((a, b) => a - b);
  const pieces = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (b <= a) continue;
    const hl = highlights.find((h) => h.start <= a && h.end >= b);
    const types = [...new Set(marks.filter((m) => m.start <= a && m.end >= b).map((m) => m.type))];
    pieces.push({ text: span.text.slice(a - s, b - s), start: a, color: hl?.color || null, types });
  }
  return pieces;
}

/** Ranges of quoted words — "to", “of”, 'than' — inside a span. */
export function quoteMarks(span) {
  const out = [];
  const re = /"[^"\n]{1,40}"|“[^”\n]{1,40}”|'[^'\n]{1,25}'/g;
  let m;
  while ((m = re.exec(span.text))) out.push({ start: span.start + m.index, end: span.start + m.index + m[0].length, type: "quote" });
  return out;
}

function tokens(span) {
  const out = [];
  const re = /[A-Za-z0-9'’-]+/g;
  let m;
  while ((m = re.exec(span.text))) out.push({ w: m[0].toLowerCase(), start: span.start + m.index, end: span.start + m.index + m[0].length });
  return out;
}

/**
 * For a Wrong sentence and the Right sentence after it, the words that differ:
 * "inferior than cloud" vs "inferior to cloud" marks "than" (error) and "to"
 * (fix). Word-level LCS; skipped when the sentences barely overlap, since
 * then the "difference" is the whole line and marking it adds nothing.
 */
export function diffMarks(wrongSpan, rightSpan) {
  const a = tokens(wrongSpan);
  const b = tokens(rightSpan);
  if (!a.length || !b.length || a.length > 80 || b.length > 80) return [];
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      dp[i][j] = a[i].w === b[j].w ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const same = dp[0][0];
  if (same < Math.min(a.length, b.length) / 2) return [];
  const keepA = new Set();
  const keepB = new Set();
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i].w === b[j].w) { keepA.add(i++); keepB.add(j++); }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  const marks = [];
  a.forEach((t, i) => { if (!keepA.has(i)) marks.push({ start: t.start, end: t.end, type: "error" }); });
  b.forEach((t, j) => { if (!keepB.has(j)) marks.push({ start: t.start, end: t.end, type: "fix" }); });
  return marks;
}

/** Diff marks for every Wrong item followed by a Right item in one rule card. */
export function groupDiffMarks(items) {
  const out = [];
  for (let i = 0; i < items.length - 1; i++) {
    if (items[i].tone === "wrong" && items[i + 1].tone === "right") out.push(...diffMarks(items[i].body, items[i + 1].body));
  }
  return out;
}

/** All case-insensitive occurrences of `q` in the raw text. */
export function findMatches(raw, q) {
  const needle = String(q ?? "").trim().toLowerCase();
  if (needle.length < 2) return [];
  const hay = String(raw ?? "").toLowerCase();
  const out = [];
  let at = hay.indexOf(needle);
  while (at >= 0 && out.length < 500) {
    out.push({ start: at, end: at + needle.length });
    at = hay.indexOf(needle, at + needle.length);
  }
  return out;
}
