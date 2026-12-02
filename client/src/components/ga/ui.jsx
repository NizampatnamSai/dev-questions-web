import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { STATUS_META } from "./gaModel";

// Small presentational pieces shared across the GA module.

export const btn = {
  primary: "inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-xl bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-50 disabled:cursor-not-allowed transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400",
  secondary: "inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400",
  ghost: "inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400",
  icon: "inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400",
};

export const inputCls = "w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400/60 focus:border-amber-400";

export function Field({ label, hint, error, children, required }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs font-semibold text-slate-600 dark:text-slate-300">
        {label}{required && <span className="text-red-500"> *</span>}
      </label>
      {typeof children === "function" ? children(id) : children}
      {error ? <p className="text-[11px] text-red-600 dark:text-red-400">{error}</p> : hint ? <p className="text-[11px] text-slate-400">{hint}</p> : null}
    </div>
  );
}

// Overlays render outside the page flow so card overflow, spacing margins and
// animated (transformed) ancestors can't clip or offset them. Inside a
// full-screen reader they must live in the full-screen element to be visible.
export const overlayRoot = () => document.fullscreenElement || document.body;

export function Modal({ open, onClose, title, children, footer, wide = false, labelledBy }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    const prev = document.activeElement;
    const t = setTimeout(() => ref.current?.querySelector("input,select,textarea,button")?.focus(), 30);
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); closeRef.current?.(); } };
    window.addEventListener("keydown", onKey);
    return () => { clearTimeout(t); window.removeEventListener("keydown", onKey); prev?.focus?.(); };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[980] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-labelledby={labelledBy}>
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-[1px]" onClick={onClose} aria-hidden="true" />
      <div ref={ref} className={`relative w-full ${wide ? "sm:max-w-2xl" : "sm:max-w-lg"} max-h-[92vh] flex flex-col bg-white dark:bg-slate-900 rounded-t-2xl sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700`}>
        <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <h3 id={labelledBy} className="text-base font-bold text-slate-800 dark:text-slate-100">{title}</h3>
          <button type="button" onClick={onClose} className={btn.icon} aria-label="Close">✕</button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap justify-end gap-2">{footer}</div>}
      </div>
    </div>,
    overlayRoot()
  );
}

/** Three-dot menu. items: [{ label, icon, onClick, danger, disabled } | "divider"] */
export function ActionMenu({ items, label = "More actions" }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const ref = useRef(null);
  const menuRef = useRef(null);
  useLayoutEffect(() => {
    if (!open || !ref.current || !menuRef.current) return;
    const b = ref.current.getBoundingClientRect();
    const m = menuRef.current.getBoundingClientRect();
    const below = b.bottom + 4;
    const top = below + m.height > window.innerHeight - 8 ? Math.max(8, b.top - m.height - 4) : below;
    setPos({ top, left: Math.max(8, b.right - m.width) });
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!ref.current?.contains(e.target) && !menuRef.current?.contains(e.target)) setOpen(false); };
    // Close once the button has really scrolled away; a few pixels of settling
    // after a tap must not dismiss the menu.
    const startTop = ref.current.getBoundingClientRect().top;
    const onMove = () => { if (Math.abs((ref.current?.getBoundingClientRect().top ?? 0) - startTop) > 60) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => { window.removeEventListener("scroll", onMove, true); window.removeEventListener("resize", onMove); document.removeEventListener("mousedown", onDown); document.removeEventListener("touchstart", onDown); window.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button type="button" className={btn.icon} aria-haspopup="menu" aria-expanded={open} aria-label={label} onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}>
        <span aria-hidden="true" className="text-lg leading-none">⋮</span>
      </button>
      {open && createPortal(
        <div ref={menuRef} role="menu" style={{ top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? "visible" : "hidden" }} className={`fixed z-[970] min-w-[210px] py-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl`}>
          {items.filter(Boolean).map((it, i) =>
            it === "divider" ? (
              <div key={i} className="my-1 border-t border-slate-100 dark:border-slate-800" />
            ) : (
              <button
                key={i}
                role="menuitem"
                type="button"
                disabled={it.disabled}
                onClick={(e) => { e.stopPropagation(); setOpen(false); it.onClick(); }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-[13px] text-left disabled:opacity-40 ${it.danger ? "text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30" : "text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"}`}
              >
                <span aria-hidden="true" className="w-4 text-center">{it.icon}</span>{it.label}
              </button>
            )
          )}
        </div>,
        overlayRoot()
      )}
    </div>
  );
}

export function Chip({ active, onClick, children, title }) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={active}
      onClick={onClick}
      className={`flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
        active ? "bg-amber-600 border-amber-600 text-white" : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-amber-300"
      }`}
    >
      {children}
    </button>
  );
}

export function TypeBadge({ type }) {
  return type === "monthly" ? (
    <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">Monthly</span>
  ) : (
    <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300">Weekly</span>
  );
}

export function StatusPill({ pdf }) {
  const s = STATUS_META[pdf.extractedTextStatus] || STATUS_META.pending;
  const spinning = pdf.extractedTextStatus === "processing" || pdf.extractedTextStatus === "pending";
  return (
    <span title={pdf.extractError || s.label} className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${s.cls}`}>
      {spinning && <span className="w-2.5 h-2.5 rounded-full border-2 border-current border-t-transparent animate-spin" aria-hidden="true" />}
      {s.label}
    </span>
  );
}

export function Spinner({ className = "w-4 h-4" }) {
  return <span className={`inline-block rounded-full border-2 border-current border-t-transparent animate-spin ${className}`} aria-hidden="true" />;
}

export function EmptyState({ icon, title, children, action }) {
  return (
    <div className="text-center py-12 px-6 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/30">
      <div className="text-4xl mb-3" aria-hidden="true">{icon}</div>
      <p className="font-bold text-slate-700 dark:text-slate-200">{title}</p>
      {children && <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function SkeletonRows({ rows = 4 }) {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-14 rounded-xl bg-slate-100 dark:bg-slate-800/70 animate-pulse" />
      ))}
    </div>
  );
}

export function ProgressBar({ value, label }) {
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className="space-y-1" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="flex justify-between text-[11px] font-semibold text-slate-500"><span>{label}</span><span>{pct}%</span></div>
      <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
        <div className="h-full bg-amber-500 transition-[width] duration-200" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
