import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import toast from "react-hot-toast";
import {
  addHighlight, findMatches, groupDiffMarks, groupRules, guessTitle, parseRules,
  quoteMarks, remapHighlights, removeHighlight, sliceSpan, countRules,
} from "../../utils/rulesParse";
import {
  deleteNote, listNotes, newId, saveNote, subscribeNotes, syncNotes, syncStatus,
} from "../../utils/grammarNotesStore";

// English Rules: paste grammar-rule notes once, then read them laid out as
// rule cards — headings in bold, Wrong lines in red, Right lines in green,
// the word that changes between them marked, quoted words ("to", "of")
// called out — and highlight anything by selecting it. Notes live on this
// device (offline, no login needed) and sync to the account when signed in.

const PLACEHOLDER = `* Prefer / Senior / Junior / Superior / Inferior / Prior: Always take "to", never "than".
	• Wrong: Legacy systems are inferior than cloud architecture.
	• Right: Legacy systems are inferior to cloud architecture.
* Comprise vs. Consist: Comprise is never followed by "of" in active voice; Consist always takes "of".
	• Right: The committee comprises five members. / The committee consists of five members.
* Despite vs. In spite: Despite never takes "of"; In spite always takes "of".`;

const COLORS = [
  { id: "yellow", label: "Yellow", swatch: "bg-yellow-300", mark: "bg-yellow-200/90 dark:bg-yellow-400/35" },
  { id: "green", label: "Green", swatch: "bg-emerald-300", mark: "bg-emerald-200/90 dark:bg-emerald-400/30" },
  { id: "pink", label: "Pink", swatch: "bg-pink-300", mark: "bg-pink-200/90 dark:bg-pink-400/30" },
  { id: "blue", label: "Blue", swatch: "bg-sky-300", mark: "bg-sky-200/90 dark:bg-sky-400/30" },
];
const MARK_CLS = Object.fromEntries(COLORS.map((c) => [c.id, c.mark]));

const SIZES = [14, 15, 16, 17, 18, 20, 22];
const SIZE_KEY = "devquiz_rules_font";
const LAST_KEY = "devquiz_rules_last";

const STATUS_STYLE = {
  synced: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300",
  syncing: "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300",
  offline: "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300",
  local: "bg-slate-100 text-slate-600 dark:bg-white/5 dark:text-slate-300",
  error: "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300",
  idle: "bg-slate-100 text-slate-600 dark:bg-white/5 dark:text-slate-300",
};

const ghostBtn = "px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5 transition disabled:opacity-40";

function useNotes() {
  const [notes, setNotes] = useState(null);
  const load = useCallback(() => { listNotes().then(setNotes); }, []);
  useEffect(() => {
    load();
    return subscribeNotes(load);
  }, [load]);
  return notes;
}

const useSyncStatus = () => useSyncExternalStore(subscribeNotes, syncStatus);

function fmtDate(ms) {
  if (!ms) return "";
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

// ── Rendering one span (label or body) as offset-tagged pieces ───────────────

const PIECE_TYPE_CLS = {
  quote: "font-semibold text-indigo-700 dark:text-indigo-300",
  error: "line-through decoration-2 decoration-red-500 text-red-700 dark:text-red-300 font-semibold",
  fix: "underline decoration-2 underline-offset-2 decoration-emerald-500 text-emerald-700 dark:text-emerald-300 font-bold",
  match: "outline outline-2 outline-orange-400 rounded-sm",
};

function Pieces({ span, highlights, marks }) {
  if (!span) return null;
  return sliceSpan(span, highlights, marks).map((p) => (
    <span
      key={p.start}
      data-o={p.start}
      className={[p.color ? `${MARK_CLS[p.color]} rounded-sm` : "", ...p.types.map((t) => PIECE_TYPE_CLS[t])].join(" ")}
    >
      {p.text}
    </span>
  ));
}

const TONE = {
  wrong: { box: "border-red-200 bg-red-50/70 dark:border-red-500/20 dark:bg-red-500/5", icon: "✗", iconCls: "text-red-600 dark:text-red-400", label: "text-red-700 dark:text-red-300" },
  right: { box: "border-emerald-200 bg-emerald-50/70 dark:border-emerald-500/20 dark:bg-emerald-500/5", icon: "✓", iconCls: "text-emerald-600 dark:text-emerald-400", label: "text-emerald-700 dark:text-emerald-300" },
  info: { box: "border-sky-200 bg-sky-50/60 dark:border-sky-500/20 dark:bg-sky-500/5", icon: "ℹ", iconCls: "text-sky-600 dark:text-sky-400", label: "text-sky-700 dark:text-sky-300" },
};

function Item({ block, highlights, marks, practice, revealed, onReveal }) {
  const tone = TONE[block.tone];
  const hidden = practice && block.tone === "right" && !revealed;
  const inner = (
    <>
      {block.label && (
        <span className={`font-bold ${tone ? tone.label : "text-slate-700 dark:text-slate-200"}`}>
          <Pieces span={block.label} highlights={highlights} marks={marks} />:{" "}
        </span>
      )}
      <Pieces span={block.body} highlights={highlights} marks={marks} />
    </>
  );
  if (!tone) {
    return (
      <li className="flex gap-2" style={{ marginLeft: `${(block.depth - 1) * 1.25}rem` }}>
        <span className="text-slate-400 select-none" aria-hidden="true">•</span>
        <span>{inner}</span>
      </li>
    );
  }
  return (
    <li className={`flex gap-2 rounded-xl border px-3 py-2 ${tone.box}`} style={{ marginLeft: `${(block.depth - 1) * 1.25}rem` }}>
      <span className={`font-black select-none ${tone.iconCls}`} aria-hidden="true">{tone.icon}</span>
      {hidden ? (
        <button type="button" onClick={onReveal} className="text-left text-emerald-700 dark:text-emerald-300 font-semibold">
          <span className="blur-sm select-none" aria-hidden="true">{block.body.text}</span>
          <span className="sr-only">Show the correct sentence</span>
          <span className="ml-2 text-[0.8em] not-italic underline">Tap to reveal</span>
        </button>
      ) : (
        <span>{inner}</span>
      )}
    </li>
  );
}

const RuleCard = memo(function RuleCard({ group, index, highlights, matches, practice, revealed, onReveal }) {
  const { head, items } = group;
  const marks = useMemo(() => {
    const m = [...groupDiffMarks(items), ...matches];
    for (const b of [head, ...items]) m.push(...quoteMarks(b.body));
    return m;
  }, [head, items, matches]);

  if (head.kind === "heading") {
    return (
      <h3 className="pt-3 text-[1.15em] font-black text-slate-800 dark:text-slate-100 border-b border-slate-200 dark:border-white/10 pb-1">
        <Pieces span={head.body} highlights={highlights} marks={marks} />
      </h3>
    );
  }
  if (head.kind !== "rule") {
    return (
      <div className="space-y-2">
        <p className="text-slate-700 dark:text-slate-200">
          {head.label && <span className="font-bold"><Pieces span={head.label} highlights={highlights} marks={marks} />: </span>}
          <Pieces span={head.body} highlights={highlights} marks={marks} />
        </p>
        {items.length > 0 && (
          <ul className="space-y-1.5">
            {items.map((b) => <Item key={b.line} block={b} highlights={highlights} marks={marks} practice={practice} revealed={revealed.has(b.line)} onReveal={() => onReveal(b.line)} />)}
          </ul>
        )}
      </div>
    );
  }
  return (
    <article className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/60 p-3.5 sm:p-4 space-y-2 shadow-sm">
      <div className="flex gap-2.5">
        <span className="shrink-0 w-6 h-6 rounded-lg bg-indigo-100 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[0.7em] font-black flex items-center justify-center select-none" aria-hidden="true">
          {index}
        </span>
        <div className="min-w-0">
          {head.label && (
            <h3 className="font-black text-slate-800 dark:text-slate-100 leading-snug">
              <Pieces span={head.label} highlights={highlights} marks={marks} />
            </h3>
          )}
          <p className={head.label ? "text-slate-700 dark:text-slate-200 mt-0.5" : "font-semibold text-slate-800 dark:text-slate-100"}>
            <Pieces span={head.body} highlights={highlights} marks={marks} />
          </p>
        </div>
      </div>
      {items.length > 0 && (
        <ul className="space-y-1.5 pl-0 sm:pl-8">
          {items.map((b) => <Item key={b.line} block={b} highlights={highlights} marks={marks} practice={practice} revealed={revealed.has(b.line)} onReveal={() => onReveal(b.line)} />)}
        </ul>
      )}
    </article>
  );
});

// ── Selection → raw offsets ───────────────────────────────────────────────────

function boundary(root, node, offset, isEnd) {
  if (node.nodeType === Node.TEXT_NODE) {
    const el = node.parentElement?.closest("[data-o]");
    if (el && root.contains(el)) return Number(el.dataset.o) + offset;
  }
  // The boundary sits on an element (e.g. a triple-click selects whole
  // blocks): use the first piece after it (start) or the last before it (end).
  const point = document.createRange();
  try { point.setStart(node, offset); } catch { return null; }
  const leaves = root.querySelectorAll("[data-o]");
  if (!isEnd) {
    for (const l of leaves) if (point.comparePoint(l, 0) >= 0) return Number(l.dataset.o);
  } else {
    for (let i = leaves.length - 1; i >= 0; i--) {
      const l = leaves[i];
      if (point.comparePoint(l, l.childNodes.length) <= 0) return Number(l.dataset.o) + l.textContent.length;
    }
  }
  return null;
}

function selectionOffsets(root) {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!root.contains(r.commonAncestorContainer)) return null;
  const start = boundary(root, r.startContainer, r.startOffset, false);
  const end = boundary(root, r.endContainer, r.endOffset, true);
  if (start == null || end == null || end <= start) return null;
  return { start, end };
}

// ── Editor ────────────────────────────────────────────────────────────────────

function NoteEditor({ initial, onSave, onCancel }) {
  const [title, setTitle] = useState(initial?.title || "");
  const [text, setText] = useState(initial?.text || "");
  const rules = useMemo(() => countRules(text), [text]);
  const submit = () => {
    if (!text.trim()) { toast.error("Paste your notes first"); return; }
    onSave({ title: title.trim() || guessTitle(text), text });
  };
  return (
    <div className="space-y-3">
      <input
        className="input-light text-sm"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Title (optional) — e.g. Prepositions with comparatives"
        maxLength={200}
      />
      <textarea
        className="input-light font-mono text-[13px] leading-relaxed min-h-[240px] resize-y"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={PLACEHOLDER}
        autoFocus
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); submit(); }
          // Tab indents (sub-points) instead of leaving the box.
          if (e.key === "Tab" && !e.shiftKey) {
            e.preventDefault();
            const el = e.currentTarget;
            const { selectionStart: a, selectionEnd: b } = el;
            setText((t) => t.slice(0, a) + "\t" + t.slice(b));
            requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = a + 1; });
          }
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-slate-400 max-w-xl">
          Start each rule with <b>*</b> or <b>-</b> and put its points on indented lines (<b>•</b> or Tab). <b>Wrong:</b> / <b>Right:</b> lines are coloured red and green, and the word that changes between them is marked. Lines starting with <b>#</b> become section headings.
          {text.trim() && <> · <b>{rules}</b> rule{rules === 1 ? "" : "s"} found</>}
        </p>
        <div className="flex gap-2">
          {onCancel && (
            <button type="button" onClick={onCancel} className="px-4 py-2 text-sm rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5">
              Cancel
            </button>
          )}
          <button type="button" onClick={submit} className="btn-primary" title="Ctrl/⌘ + Enter">
            📘 Save &amp; read
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Main ──────────────────────────────────────────────────────────────────────

export default function RulesReader({ confirm }) {
  const notes = useNotes();
  const status = useSyncStatus();
  const [activeId, setActiveId] = useState(() => {
    try { return localStorage.getItem(LAST_KEY) || null; } catch { return null; }
  });
  const [editing, setEditing] = useState(null); // null | "new" | note id
  const [size, setSize] = useState(() => {
    const n = Number(localStorage.getItem(SIZE_KEY));
    return SIZES.includes(n) ? n : 16;
  });
  const [q, setQ] = useState("");
  const [practice, setPractice] = useState(false);
  const [revealed, setRevealed] = useState(() => new Set());
  const [pending, setPending] = useState(null); // { start, end } of the current selection
  const lastSel = useRef(null); // last non-empty selection — a tap on the bar can clear the live one first
  const readerRef = useRef(null);

  useEffect(() => { syncNotes(); }, []);

  const active = useMemo(() => {
    if (!notes) return null;
    return notes.find((n) => n.id === activeId) || notes[0] || null;
  }, [notes, activeId]);

  useEffect(() => {
    try { if (active) localStorage.setItem(LAST_KEY, active.id); } catch { /* ignore */ }
    setRevealed(new Set());
    setPending(null);
    lastSel.current = null;
  }, [active?.id]);

  useEffect(() => { try { localStorage.setItem(SIZE_KEY, String(size)); } catch { /* ignore */ } }, [size]);

  const groups = useMemo(() => (active ? groupRules(parseRules(active.text)) : []), [active?.text]);
  const matches = useMemo(() => findMatches(active?.text, q).map((m) => ({ ...m, type: "match" })), [active?.text, q]);
  const ruleNumbers = useMemo(() => {
    let n = 0;
    return groups.map((g) => (g.head.kind === "rule" ? ++n : null));
  }, [groups]);

  // Track the reader's selection, on mouse and touch alike.
  useEffect(() => {
    let t = null;
    const onChange = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const root = readerRef.current;
        const sel = root ? selectionOffsets(root) : null;
        if (sel) lastSel.current = sel;
        setPending(sel);
      }, 150);
    };
    document.addEventListener("selectionchange", onChange);
    return () => { document.removeEventListener("selectionchange", onChange); clearTimeout(t); };
  }, []);

  const applyHighlight = async (color) => {
    const sel = pending || lastSel.current;
    if (!sel || !active) return;
    const highlights = color ? addHighlight(active.highlights || [], sel.start, sel.end, color) : removeHighlight(active.highlights || [], sel.start, sel.end);
    window.getSelection()?.removeAllRanges();
    lastSel.current = null;
    setPending(null);
    await saveNote({ ...active, highlights });
  };

  const save = async ({ title, text }) => {
    if (editing && editing !== "new") {
      const old = notes.find((n) => n.id === editing);
      const saved = await saveNote({ ...old, title, text, highlights: remapHighlights(old.text, text, old.highlights || []) });
      setActiveId(saved.id);
      toast.success("Notes updated");
    } else {
      const saved = await saveNote({ id: newId(), title, text, highlights: [] });
      setActiveId(saved.id);
      toast.success("Notes saved — happy reading");
    }
    setEditing(null);
  };

  const remove = (note) => {
    confirm({
      title: `Delete “${note.title || "Untitled notes"}”?`,
      message: "The notes and your highlights in them are deleted from this device and, once synced, from your account.",
      confirmLabel: "Delete",
      onConfirm: async () => {
        await deleteNote(note.id);
        setActiveId(null);
        toast.success("Notes deleted");
      },
    });
  };

  const clearHighlights = (note) => {
    confirm({
      title: "Remove all highlights?",
      message: `Clears every highlight in “${note.title || "Untitled notes"}”. The notes themselves stay.`,
      confirmLabel: "Remove",
      onConfirm: () => saveNote({ ...note, highlights: [] }),
    });
  };

  if (notes === null) return <div className="h-40 rounded-xl bg-slate-100 dark:bg-white/5 animate-pulse" />;

  const statusPill = status.message && (
    <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold ${STATUS_STYLE[status.state] || STATUS_STYLE.idle}`} role="status">
      {status.state === "synced" ? "☁️" : status.state === "syncing" ? "⏳" : status.state === "error" ? "⚠️" : "📱"} {status.message}
    </span>
  );

  if (editing || !notes.length) {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {editing && editing !== "new" ? "Edit your notes — highlights move with the text they cover." : "Paste your English grammar rules. They're saved on this device, so you can read them offline and without signing in."}
          </p>
          {statusPill}
        </div>
        <NoteEditor
          key={editing || "first"}
          initial={editing && editing !== "new" ? notes.find((n) => n.id === editing) : null}
          onSave={save}
          onCancel={notes.length ? () => setEditing(null) : null}
        />
      </div>
    );
  }

  const highlights = active?.highlights || [];

  return (
    <div className="space-y-3">
      {/* Notes picker */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar flex-1 min-w-0" role="tablist" aria-label="Your notes">
          {notes.map((n) => (
            <button
              key={n.id}
              role="tab"
              aria-selected={n.id === active?.id}
              onClick={() => setActiveId(n.id)}
              className={`shrink-0 max-w-[220px] text-left px-3 py-1.5 rounded-xl border text-xs transition ${
                n.id === active?.id
                  ? "border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/10 dark:text-indigo-200"
                  : "border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5"
              }`}
              title={n.title}
            >
              <span className="block font-bold truncate">{n.title || "Untitled notes"}</span>
              <span className="block text-[10px] opacity-70">{countRules(n.text)} rules · {fmtDate(n.updatedAt)}</span>
            </button>
          ))}
        </div>
        <button type="button" onClick={() => setEditing("new")} className="btn-primary text-sm shrink-0">＋ Paste new notes</button>
      </div>

      {statusPill && <div>{statusPill}</div>}

      {active && (
        <>
          {/* Reading toolbar */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 dark:bg-white/5 p-2 sticky top-14 md:top-[60px] z-10 backdrop-blur">
            <label className="relative flex-1 min-w-[160px]">
              <span className="sr-only">Find in these notes</span>
              <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400" aria-hidden="true">🔍</span>
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Find in these notes…"
                className="input-light text-sm !pl-8 !py-1.5"
              />
            </label>
            {q.trim().length >= 2 && <span className="text-[11px] text-slate-500">{matches.length} found</span>}
            <div className="flex items-center gap-1" aria-label="Text size">
              <button type="button" className={ghostBtn} onClick={() => setSize((s) => SIZES[Math.max(0, SIZES.indexOf(s) - 1)])} disabled={size === SIZES[0]} title="Smaller text">A−</button>
              <button type="button" className={ghostBtn} onClick={() => setSize((s) => SIZES[Math.min(SIZES.length - 1, SIZES.indexOf(s) + 1)])} disabled={size === SIZES[SIZES.length - 1]} title="Larger text">A+</button>
            </div>
            <button
              type="button"
              className={`${ghostBtn} ${practice ? "!border-emerald-300 !bg-emerald-50 !text-emerald-700 dark:!bg-emerald-500/10 dark:!text-emerald-300" : ""}`}
              onClick={() => { setPractice((p) => !p); setRevealed(new Set()); }}
              aria-pressed={practice}
              title="Hide the Right sentences so you can test yourself"
            >
              🎯 Practice {practice ? "on" : "off"}
            </button>
            <button type="button" className={ghostBtn} onClick={() => setEditing(active.id)}>✏️ Edit</button>
            {highlights.length > 0 && <button type="button" className={ghostBtn} onClick={() => clearHighlights(active)}>🧽 Clear highlights</button>}
            <button type="button" className={`${ghostBtn} text-red-600 dark:text-red-400`} onClick={() => remove(active)}>🗑 Delete</button>
          </div>

          <p className="text-[11px] text-slate-400">
            Select any text to highlight it. {highlights.length > 0 && `${highlights.length} highlight${highlights.length === 1 ? "" : "s"} in these notes.`}
          </p>

          {/* The notes */}
          <div ref={readerRef} className="space-y-3 leading-relaxed" style={{ fontSize: `${size}px` }}>
            {groups.map((g, i) => (
              <RuleCard
                key={g.head.line}
                group={g}
                index={ruleNumbers[i]}
                highlights={highlights}
                matches={matches}
                practice={practice}
                revealed={revealed}
                onReveal={(line) => setRevealed((s) => new Set(s).add(line))}
              />
            ))}
          </div>
        </>
      )}

      {/* Highlight bar — shows while text in the notes is selected */}
      {pending && (
        <div
          className="fixed left-1/2 -translate-x-1/2 bottom-24 md:bottom-8 z-50 flex items-center gap-1.5 rounded-2xl bg-slate-900 text-white shadow-2xl px-2.5 py-2"
          role="toolbar"
          aria-label="Highlight the selected text"
          // Keep the text selection alive while a colour is pressed.
          onMouseDown={(e) => e.preventDefault()}
          onPointerDown={(e) => e.preventDefault()}
        >
          <span className="text-[11px] font-semibold px-1 opacity-80">Highlight</span>
          {COLORS.map((c) => (
            <button key={c.id} type="button" onClick={() => applyHighlight(c.id)} title={c.label} aria-label={`Highlight ${c.label}`} className={`w-7 h-7 rounded-full ${c.swatch} ring-2 ring-white/30 hover:ring-white transition`} />
          ))}
          <button type="button" onClick={() => applyHighlight(null)} className="ml-1 px-2 h-7 rounded-lg text-[11px] font-semibold bg-white/10 hover:bg-white/20" title="Remove highlight from the selection">
            Erase
          </button>
        </div>
      )}
    </div>
  );
}
