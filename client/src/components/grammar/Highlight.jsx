import { memo } from "react";

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Wraps every occurrence of any search term in <mark> (case-insensitive). */
function Highlight({ text, query, className = "" }) {
  const value = String(text ?? "");
  const terms = String(query ?? "").trim().split(/\s+/).filter(Boolean);
  if (!terms.length || !value) return <span className={className}>{value}</span>;
  const re = new RegExp(`(${terms.sort((a, b) => b.length - a.length).map(escapeRe).join("|")})`, "gi");
  const parts = value.split(re);
  return (
    <span className={className}>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="bg-yellow-200/80 dark:bg-yellow-400/30 text-inherit rounded px-0.5">
            {p}
          </mark>
        ) : (
          p
        ),
      )}
    </span>
  );
}

export default memo(Highlight);
