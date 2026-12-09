import { useState } from "react";
import toast from "react-hot-toast";
import ImportPreview from "./ImportPreview";
import { parseBulkText } from "../../utils/grammarParse";

const PLACEHOLDER = `Abundant - Existing in large quantities.
Benevolent: Kind and generous.
Candid | Truthful and straightforward.
Diligent
Showing care and effort in work.
Example: She is a diligent student.
Eloquent (adj.) - Fluent and persuasive in speaking.`;

export default function BulkPaste({ onImported }) {
  const [text, setText] = useState("");
  const [items, setItems] = useState([]);

  const parse = () => {
    if (!text.trim()) {
      toast.error("Paste some words first");
      return;
    }
    const parsed = parseBulkText(text);
    if (!parsed.length) {
      toast.error("Couldn't find any words in that text");
      return;
    }
    setItems(parsed);
    toast.success(`Found ${parsed.length} word${parsed.length === 1 ? "" : "s"} — review them below`);
  };

  const clear = () => { setItems([]); };

  return (
    <div className="space-y-4">
      <div>
        <textarea
          className="input-light font-mono text-[13px] leading-relaxed min-h-[180px] resize-y"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={PLACEHOLDER}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); parse(); }
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-2 mt-2">
          <p className="text-[11px] text-slate-400 max-w-xl">
            One word per line as <b>Word - Meaning</b>, <b>Word: Meaning</b>, <b>Word | Meaning</b>, or the word on one line and its meaning on the next.
            Numbering, bullets, “(adj.)” and lines starting with <b>Example:</b> / <b>Synonyms:</b> / <b>Antonyms:</b> / <b>Notes:</b> are understood too.
          </p>
          <div className="flex gap-2">
            {text && (
              <button type="button" onClick={() => { setText(""); setItems([]); }} className="px-4 py-2 text-sm rounded-xl border border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/5">
                Clear text
              </button>
            )}
            <button type="button" onClick={parse} className="btn-primary" title="Ctrl/⌘ + Enter">
              🔍 Parse &amp; Preview
            </button>
          </div>
        </div>
      </div>

      <ImportPreview
        items={items}
        setItems={setItems}
        onImported={(o) => {
          // Once everything from the paste is saved, clear the textarea so
          // tomorrow's paste starts fresh.
          if (o.failed === 0 && o.cancelled === 0) setText("");
          onImported?.(o);
        }}
        onClear={clear}
      />
    </div>
  );
}
