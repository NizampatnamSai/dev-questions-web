import { useRef, useState } from "react";
import toast from "react-hot-toast";
import ImportPreview from "./ImportPreview";
import { parseCsv, csvRowsToItems, downloadBlob, SAMPLE_CSV } from "../../utils/grammarParse";

const MAX_BYTES = 20 * 1024 * 1024;

export default function CsvImport({ onImported }) {
  const [items, setItems] = useState([]);
  const [file, setFile] = useState(null);
  const [parsing, setParsing] = useState(0); // 0 = idle, else progress 0..1 (+ε)
  const [note, setNote] = useState("");
  const [drag, setDrag] = useState(false);
  const inputRef = useRef(null);

  const handleFile = async (f) => {
    if (!f) return;
    if (!/\.(csv|txt)$/i.test(f.name) && !/csv|text\/plain/.test(f.type)) {
      toast.error("Please choose a .csv file");
      return;
    }
    if (f.size > MAX_BYTES) {
      toast.error("File is larger than 20 MB — split it into smaller files");
      return;
    }
    setFile({ name: f.name, size: f.size });
    setItems([]);
    setNote("");
    setParsing(0.01);
    try {
      const text = await f.text();
      const rows = await parseCsv(text, (p) => setParsing(Math.max(0.01, p * 0.9)));
      const { items: parsed, hasHeader, unknownColumns } = await csvRowsToItems(rows);
      if (!parsed.length) {
        toast.error("No rows found in this file");
        setFile(null);
        return;
      }
      setItems(parsed);
      const bits = [];
      bits.push(hasHeader ? "Columns matched by header row." : "No header row — assumed order word, meaning, part_of_speech, example, synonyms, antonyms, notes.");
      if (unknownColumns.length) bits.push(`Ignored column(s): ${unknownColumns.join(", ")}.`);
      setNote(bits.join(" "));
      // Reading the file doesn't save anything — say so, or it looks like nothing happened.
      toast.success(`Read ${parsed.length} word${parsed.length === 1 ? "" : "s"} from ${f.name} — review them, then press “Save All”`, { duration: 5000 });
    } catch (err) {
      console.error(err);
      toast.error("Couldn't read that file — is it a valid UTF-8 CSV?");
      setFile(null);
    } finally {
      setParsing(0);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const clear = () => { setItems([]); setFile(null); setNote(""); };

  return (
    <div className="space-y-4">
      <div
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); handleFile(e.dataTransfer.files?.[0]); }}
        className={`rounded-2xl border-2 border-dashed p-6 text-center transition ${
          drag ? "border-indigo-400 bg-indigo-50/60 dark:bg-indigo-500/10" : "border-slate-200 dark:border-white/10"
        }`}
      >
        <p className="text-3xl mb-2">📄</p>
        <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Drop a CSV file here, or</p>
        <button type="button" onClick={() => inputRef.current?.click()} className="btn-primary mx-auto mt-3" disabled={!!parsing}>
          Choose CSV file
        </button>
        <input ref={inputRef} type="file" accept=".csv,text/csv,text/plain" className="hidden" onChange={(e) => handleFile(e.target.files?.[0])} />
        <p className="text-[11px] text-slate-400 mt-3">
          Expected columns: <code className="px-1 rounded bg-slate-100 dark:bg-white/10">word,meaning,part_of_speech,example,synonyms,antonyms,notes</code>
          {" · "}
          <button type="button" className="text-indigo-500 hover:underline" onClick={() => downloadBlob(SAMPLE_CSV, "grammar-words-sample.csv")}>
            Download sample
          </button>
        </p>
      </div>

      {!!parsing && (
        <div>
          <p className="text-xs text-slate-500 mb-1">Reading {file?.name}…</p>
          <div className="h-2 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
            <div className="h-full bg-gradient-to-r from-indigo-500 to-purple-500 transition-all" style={{ width: `${Math.round(parsing * 100)}%` }} />
          </div>
        </div>
      )}

      {file && !parsing && items.length > 0 && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          <span className="font-semibold text-slate-700 dark:text-slate-200">{file.name}</span> · {items.length} row{items.length === 1 ? "" : "s"} · {note}
        </p>
      )}

      <ImportPreview items={items} setItems={setItems} onImported={onImported} onClear={clear} />
    </div>
  );
}
