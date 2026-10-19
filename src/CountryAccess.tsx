import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Globe2 } from "lucide-react";
import { countries, text } from "./lib";
import "./select.css";

/* Pick which countries a user may see. Nothing picked = every country. */
export function CountryAccess({ value, onChange, language, disabled }: {
  value: string[];
  onChange: (codes: string[]) => void;
  language: "en" | "ar";
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; width: number; maxHeight: number; dir: string } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const name = (code: string) => {
    const c = countries.find((x) => x.code === code);
    return c ? (language === "ar" ? c.arabicName : c.name) : code;
  };

  useLayoutEffect(() => {
    if (!open || !trigger.current) return;
    const r = trigger.current.getBoundingClientRect();
    const below = window.innerHeight - r.bottom - 12;
    const up = below < 240 && r.top > below;
    setPos({
      left: Math.max(8, Math.min(r.left, window.innerWidth - Math.max(r.width, 260) - 8)),
      width: Math.max(r.width, 260),
      maxHeight: Math.min(360, (up ? r.top : below) - 4),
      dir: getComputedStyle(trigger.current).direction,
      ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
    });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!trigger.current?.contains(t) && !panel.current?.contains(t)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const scroll = (e: Event) => { if (!panel.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", scroll, true);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); window.removeEventListener("scroll", scroll, true); };
  }, [open]);

  const toggle = (code: string) => onChange(value.includes(code) ? value.filter((c) => c !== code) : [...value, code]);
  const summary = !value.length
    ? text(language, "All countries", "كل الدول")
    : value.length <= 2 ? value.map(name).join(", ") : text(language, `${value.length} countries`, `${value.length} دول`);

  return (
    <>
      <button ref={trigger} type="button" disabled={disabled} className={`sel ca-trigger${open ? " sel-open" : ""}`} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Globe2 size={14} />
        <span className="sel-label">{summary}</span>
        <ChevronDown size={14} className="sel-chev" />
      </button>
      {open && createPortal(
        <div ref={panel} dir={pos?.dir} className="sel-panel ca-panel" style={pos ? { top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width, maxHeight: pos.maxHeight } : { visibility: "hidden", top: 0, left: 0 }}>
          <div className={`sel-opt ca-all${!value.length ? " chosen" : ""}`} onClick={() => onChange([])}>
            <span><b>{text(language, "All countries", "كل الدول")}</b> <small>{text(language, "no limit", "بلا قيود")}</small></span>
            {!value.length && <Check size={14} />}
          </div>
          {countries.map((c) => (
            <label key={c.code} className={`sel-opt ca-row${value.includes(c.code) ? " chosen" : ""}`}>
              <input type="checkbox" checked={value.includes(c.code)} onChange={() => toggle(c.code)} />
              <span>{c.flag} {language === "ar" ? c.arabicName : c.name}</span>
            </label>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
