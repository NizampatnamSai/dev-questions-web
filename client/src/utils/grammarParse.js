// Parsing + validation helpers for the Grammar Words Manager.
// The normalization rules here mirror server/routers/grammar_words.py so the
// preview shows exactly what will be saved; the server re-validates anyway.

export const PARTS_OF_SPEECH = [
  "noun", "pronoun", "verb", "adjective", "adverb", "preposition",
  "conjunction", "interjection", "determiner", "article", "phrasal verb",
  "idiom", "phrase", "other",
];

const POS_ALIASES = {
  n: "noun", nn: "noun", pron: "pronoun", v: "verb", vb: "verb",
  adj: "adjective", a: "adjective", adv: "adverb", prep: "preposition",
  conj: "conjunction", interj: "interjection", int: "interjection",
  excl: "interjection", det: "determiner", art: "article",
  "phr v": "phrasal verb", phrasal: "phrasal verb", phr: "phrase",
};

export const LIMITS = { word: 100, meaning: 2000, example: 2000, notes: 5000 };

export const wordKey = (w) => String(w ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** Returns the canonical part of speech, "" for blank, or null if unknown. */
export function normalizePos(value) {
  let v = String(value ?? "").trim().toLowerCase().replace(/\.+$/, "");
  v = v.replace(/\./g, " ").replace(/\s+/g, " ").trim();
  if (!v) return "";
  if (PARTS_OF_SPEECH.includes(v)) return v;
  if (POS_ALIASES[v]) return POS_ALIASES[v];
  if (v.endsWith("s") && PARTS_OF_SPEECH.includes(v.slice(0, -1))) return v.slice(0, -1);
  return null;
}

export const listToText = (v) => (Array.isArray(v) ? v.join(", ") : String(v ?? ""));

let _uid = 0;
const uid = () => `r${Date.now().toString(36)}${(_uid++).toString(36)}`;

export function blankItem(extra = {}) {
  return {
    _id: uid(), word: "", meaning: "", partOfSpeech: "", example: "",
    synonyms: "", antonyms: "", notes: "", dateAdded: "", ...extra,
  };
}

/** Client-side validation — returns a list of human-readable problems. */
export function validateItem(it) {
  const errs = [];
  const word = String(it.word ?? "").trim();
  const meaning = String(it.meaning ?? "").trim();
  if (!word) errs.push("Word is required");
  else if (word.length > LIMITS.word) errs.push(`Word over ${LIMITS.word} chars`);
  if (!meaning) errs.push("Meaning is required");
  else if (meaning.length > LIMITS.meaning) errs.push(`Meaning over ${LIMITS.meaning} chars`);
  if (String(it.example ?? "").length > LIMITS.example) errs.push(`Example over ${LIMITS.example} chars`);
  if (String(it.notes ?? "").length > LIMITS.notes) errs.push(`Notes over ${LIMITS.notes} chars`);
  if (normalizePos(it.partOfSpeech) === null) errs.push(`Unknown part of speech "${it.partOfSpeech}"`);
  if (it.dateAdded && !/^\d{4}-\d{2}-\d{2}$/.test(String(it.dateAdded).trim().slice(0, 10)))
    errs.push("date_added must be YYYY-MM-DD");
  return errs;
}

/** Shape a preview row into the API payload. */
export function toPayload(it) {
  return {
    word: String(it.word ?? "").trim(),
    meaning: String(it.meaning ?? "").trim(),
    partOfSpeech: normalizePos(it.partOfSpeech) ?? "",
    example: String(it.example ?? "").trim(),
    synonyms: listToText(it.synonyms),
    antonyms: listToText(it.antonyms),
    notes: String(it.notes ?? "").trim(),
    ...(it.dateAdded ? { dateAdded: String(it.dateAdded).trim().slice(0, 10) } : {}),
  };
}

const yieldToBrowser = () => new Promise((r) => setTimeout(r, 0));

// ── CSV ─────────────────────────────────────────────────────────────────────

/**
 * RFC 4180 CSV parser (quoted fields, escaped quotes, embedded newlines,
 * CRLF/LF/CR). Async and chunked — yields to the browser every ~200k chars
 * so a large file never freezes the page. onProgress gets 0..1.
 */
export async function parseCsv(text, onProgress) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  const n = text.length;
  const CHUNK = 200_000;

  for (let start = 0; start < n; start += CHUNK) {
    const end = Math.min(n, start + CHUNK);
    for (let i = start; i < end; i++) {
      const c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else field += c;
        continue;
      }
      if (c === '"' && field === "") inQuotes = true;
      else if (c === ",") { row.push(field); field = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field); field = "";
        rows.push(row); row = [];
      } else field += c;
    }
    onProgress?.(end / n);
    if (end < n) await yieldToBrowser();
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  // Drop completely blank lines.
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

const HEADER_ALIASES = {
  word: "word", term: "word", vocabulary: "word",
  meaning: "meaning", definition: "meaning", "meaning / definition": "meaning",
  part_of_speech: "partOfSpeech", partofspeech: "partOfSpeech", "part of speech": "partOfSpeech", pos: "partOfSpeech", type: "partOfSpeech",
  example: "example", examples: "example", "example sentence": "example", example_sentence: "example", sentence: "example",
  synonyms: "synonyms", synonym: "synonyms",
  antonyms: "antonyms", antonym: "antonyms",
  notes: "notes", note: "notes", "additional notes": "notes",
  date_added: "dateAdded", "date added": "dateAdded", dateadded: "dateAdded", date: "dateAdded",
};
const DEFAULT_ORDER = ["word", "meaning", "partOfSpeech", "example", "synonyms", "antonyms", "notes", "dateAdded"];

/**
 * Turn parsed CSV rows into preview items. Uses the header row to map
 * columns when present (any order, common aliases), else the documented
 * order word,meaning,part_of_speech,example,synonyms,antonyms,notes.
 */
export async function csvRowsToItems(rows) {
  if (!rows.length) return { items: [], hasHeader: false, unknownColumns: [] };
  const first = rows[0].map((h) => h.trim().toLowerCase());
  const hasHeader = first.includes("word") || first.includes("meaning") || first.includes("definition");
  let mapping = DEFAULT_ORDER;
  const unknownColumns = [];
  if (hasHeader) {
    mapping = first.map((h) => {
      const k = HEADER_ALIASES[h] ?? HEADER_ALIASES[h.replace(/[\s-]+/g, "_")] ?? null;
      if (!k && h) unknownColumns.push(h);
      return k;
    });
  }
  const body = hasHeader ? rows.slice(1) : rows;
  const items = [];
  for (let r = 0; r < body.length; r++) {
    const it = blankItem({ line: r + (hasHeader ? 2 : 1) });
    body[r].forEach((cell, c) => {
      const k = mapping[c];
      if (k) it[k] = cell.trim();
    });
    if (it.partOfSpeech) {
      const p = normalizePos(it.partOfSpeech);
      if (p !== null) it.partOfSpeech = p;
    }
    items.push(it);
    if (r % 2000 === 1999) await yieldToBrowser();
  }
  return { items, hasHeader, unknownColumns };
}

// ── Bulk paste ──────────────────────────────────────────────────────────────

const BULLET_RE = /^\s*(?:\(?\d{1,4}[.)]\s+|[-*•●▪◦►]\s+)/;
const LABEL_RE = /^(examples?|e\.g\.?|eg|ex|sentence|usage|synonyms?|syn|antonyms?|ant|notes?|pos|part of speech)\s*[:\-–—]\s*(.+)$/i;
const LABEL_FIELD = (label) => {
  const l = label.toLowerCase().replace(/\.$/, "");
  if (/^(examples?|e\.g|eg|ex|sentence|usage)$/.test(l)) return "example";
  if (/^(synonyms?|syn)$/.test(l)) return "synonyms";
  if (/^(antonyms?|ant)$/.test(l)) return "antonyms";
  if (/^(notes?)$/.test(l)) return "notes";
  return "partOfSpeech";
};
// " - ", "- ", " -", "–", "—", ":", "=" — a hyphen only counts when it
// touches whitespace, so "well-known - famous" splits after "well-known".
const SEP_RE = /\s+[-–—]{1,2}\s*|[-–—]{1,2}\s+|\s*[–—]\s*|\s*:\s*|\s+=\s+/;

const looksLikeWord = (s) => s.length > 0 && s.length <= 60 && s.split(/\s+/).length <= 6;

/** Pull "(adj.)" / "[n]" off the end of the word side, if it is a part of speech. */
function extractPosFromWord(word) {
  const m = word.match(/^(.*?)\s*[([]\s*([a-z. ]{1,20}?)\s*[)\]]\s*$/i);
  if (m && normalizePos(m[2])) return { word: m[1].trim(), pos: normalizePos(m[2]) };
  const m2 = word.match(/^(.*?),?\s+(n|v|adj|adv|prep|conj|pron|interj)\.$/i);
  if (m2) return { word: m2[1].trim(), pos: normalizePos(m2[2]) };
  return { word, pos: "" };
}

/** Pull a leading "(adj)" / "adj." off the meaning side. */
function extractPosFromMeaning(meaning) {
  const m = meaning.match(/^[([]\s*([a-z. ]{1,20}?)\s*[)\]]\s*[:\-–—]?\s*(.*)$/i);
  if (m && normalizePos(m[1])) return { meaning: m[2].trim(), pos: normalizePos(m[1]) };
  const m2 = meaning.match(/^(n|v|adj|adv|prep|conj|pron|interj)\.\s+(.*)$/i);
  if (m2) return { meaning: m2[2].trim(), pos: normalizePos(m2[1]) };
  return { meaning, pos: "" };
}

function makeItem(wordRaw, meaningRaw, line) {
  const w = extractPosFromWord(wordRaw.trim());
  const m = extractPosFromMeaning((meaningRaw ?? "").trim());
  return blankItem({ word: w.word, meaning: m.meaning, partOfSpeech: w.pos || m.pos, line });
}

/**
 * Parses free-form pasted vocabulary into preview items. Supports:
 *   Word - Meaning   Word: Meaning   Word | Meaning   Word = Meaning   Word<TAB>Meaning
 *   Word
 *   Meaning on the next line
 * plus numbered/bulleted lists, "(adj.)" part-of-speech markers, and
 * "Example: …" / "Synonyms: …" / "Antonyms: …" / "Notes: …" follow-up lines
 * that attach to the word above. Pipe/tab rows may carry extra columns in the
 * CSV order (word | meaning | pos | example | synonyms | antonyms | notes).
 */
export function parseBulkText(text) {
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  const items = [];
  let pending = null; // { word, line } waiting for its meaning on the next line

  const last = () => items[items.length - 1];

  lines.forEach((rawLine, idx) => {
    const lineNo = idx + 1;
    let line = rawLine.replace(/ /g, " ").trim();
    if (!line) return;
    line = line.replace(BULLET_RE, "").trim();
    if (!line) return;

    // "Example: …" etc. — belongs to the previous word.
    const label = line.match(LABEL_RE);
    if (label && (last() || pending)) {
      if (pending) { items.push(makeItem(pending.word, "", pending.line)); pending = null; }
      const field = LABEL_FIELD(label[1]);
      const target = last();
      if (field === "partOfSpeech") {
        const p = normalizePos(label[2]);
        target.partOfSpeech = p === null ? label[2].trim() : p;
      } else {
        target[field] = target[field] ? `${target[field]}${field === "example" || field === "notes" ? "\n" : ", "}${label[2].trim()}` : label[2].trim();
      }
      return;
    }

    // Tab or pipe separated: possibly multiple columns.
    const delim = line.includes("\t") ? "\t" : line.includes("|") ? "|" : null;
    if (delim) {
      const cols = line.split(delim).map((c) => c.trim());
      if (cols.length >= 2 && looksLikeWord(cols[0])) {
        if (pending) { items.push(makeItem(pending.word, "", pending.line)); pending = null; }
        const it = makeItem(cols[0], cols[1], lineNo);
        const extra = ["partOfSpeech", "example", "synonyms", "antonyms", "notes"];
        cols.slice(2).forEach((c, i) => {
          if (!c) return;
          if (extra[i] === "partOfSpeech") { const p = normalizePos(c); it.partOfSpeech = p === null ? c : p; }
          else if (extra[i]) it[extra[i]] = c;
        });
        items.push(it);
        return;
      }
    }

    // "Word - Meaning" / "Word: Meaning" / "Word = Meaning".
    const m = line.match(SEP_RE);
    if (m && m.index > 0) {
      const left = line.slice(0, m.index).trim();
      const right = line.slice(m.index + m[0].length).trim();
      if (looksLikeWord(left) && right) {
        if (pending) { items.push(makeItem(pending.word, "", pending.line)); pending = null; }
        items.push(makeItem(left, right, lineNo));
        return;
      }
    }

    // A meaning that wrapped onto a second line: previous meaning has no
    // closing punctuation and this line reads like the rest of a sentence.
    const prev = last();
    if (!pending && prev?.meaning && !/[.!?;)"']$/.test(prev.meaning) &&
        (/^[a-z]/.test(line) || (/[.!?]$/.test(line) && line.includes(" ")))) {
      prev.meaning = `${prev.meaning} ${line}`;
      return;
    }

    // No separator: word on this line, meaning on the next.
    if (pending) {
      items.push(makeItem(pending.word, line, pending.line));
      pending = null;
    } else if (looksLikeWord(line)) {
      pending = { word: line, line: lineNo };
    } else if (last()) {
      // A long sentence with nothing pending continues the previous meaning.
      last().meaning = `${last().meaning} ${line}`.trim();
    } else {
      items.push(makeItem("", line, lineNo));
    }
  });

  if (pending) items.push(makeItem(pending.word, "", pending.line));
  return items;
}

// ── Misc ────────────────────────────────────────────────────────────────────

export function downloadBlob(data, filename, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const SAMPLE_CSV =
  "word,meaning,part_of_speech,example,synonyms,antonyms,notes\n" +
  'Abundant,Existing in large quantities.,adjective,Water is abundant in the valley.,"plentiful, ample",scarce,\n' +
  'Benevolent,Kind and generous.,adjective,A benevolent donor funded the school.,"kind, charitable",malevolent,\n';

export function apiError(err, fallback = "Something went wrong") {
  const d = err?.response?.data?.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d) && d[0]?.msg) return String(d[0].msg).replace(/^Value error, /, "");
  if (!err?.response) return "Network error — is the server reachable?";
  return fallback;
}
