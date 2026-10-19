import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, X } from "lucide-react";
import { text, toISODate } from "./lib";

// A single-day picker: click-through calendar with month/year arrows and Today / Yesterday / Clear.
// Value is a local ISO date (YYYY-MM-DD); "" = none. Reuses the .drp-* look of DateRangePicker.

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s: string) => {
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const monthStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);

export function DatePicker({ value, onChange, language, max, min, placeholder, className = "", disabled, dataField, align = "start", format }: {
  value: string;
  onChange: (iso: string) => void;
  language: "en" | "ar";
  max?: string;
  min?: string;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  dataField?: string;
  align?: "start" | "end";
  format?: (formatted: string) => string; // wording around the chosen date, e.g. "From 10 Oct until now"
}) {
  const v = toISODate(value); // accepts the many text formats stored on tenders
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => monthStart(parse(v) ?? new Date()));
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const tr = (en: string, ar: string) => text(language, en, ar);
  const locale = language === "ar" ? "ar" : "en-GB";
  const rtl = language === "ar";
  const today = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const onScroll = (e: Event) => { if (!pop.current?.contains(e.target as Node)) setOpen(false); };
    const close = () => setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  // Keep the whole popup on screen (it is position:fixed).
  useLayoutEffect(() => {
    if (!open || !trigger.current || !pop.current) return;
    const t = trigger.current.getBoundingClientRect();
    const p = pop.current.getBoundingClientRect();
    const m = 8;
    let left = align === "end" ? t.right - p.width : t.left;
    left = Math.max(m, Math.min(left, window.innerWidth - p.width - m));
    let top = t.bottom + 6;
    if (top + p.height > window.innerHeight - m) top = t.top - p.height - 6 >= m ? t.top - p.height - 6 : Math.max(m, window.innerHeight - p.height - m);
    setPos({ top, left });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, month]);

  const openPicker = () => { setMonth(monthStart(parse(v) ?? new Date())); setPos(null); setOpen(true); };
  const pick = (s: string) => { onChange(s); setOpen(false); };
  const blocked = (s: string) => (!!max && s > max) || (!!min && s < min);

  const first = monthStart(month);
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = [...Array(first.getDay()).fill(null), ...Array.from({ length: days }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))];
  const weekdays = Array.from({ length: 7 }, (_, i) => addDays(new Date(2024, 0, 7), i).toLocaleDateString(locale, { weekday: "narrow" }));
  const shown = parse(v)?.toLocaleDateString(locale, { day: "2-digit", month: "short", year: "numeric" });
  const go = (months: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + months, 1));
  const Prev = rtl ? ChevronRight : ChevronLeft;
  const Next = rtl ? ChevronLeft : ChevronRight;
  const PrevY = rtl ? ChevronsRight : ChevronsLeft;
  const NextY = rtl ? ChevronsLeft : ChevronsRight;

  return (
    <div className={`drp dp ${className}`} ref={root}>
      <button
        ref={trigger}
        type="button"
        disabled={disabled}
        data-field={dataField}
        className={`drp-trigger dp-trigger${v ? " on" : ""}`}
        onClick={() => (open ? setOpen(false) : openPicker())}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <CalendarDays size={15} />
        <b className="dp-text">{shown ? (format ? format(shown) : shown) : <span className="dp-ph">{placeholder ?? tr("Pick a date", "اختر تاريخاً")}</span>}</b>
        {v && !disabled && (
          <span role="button" tabIndex={0} className="drp-clear" title={tr("Clear", "مسح")} onClick={(e) => { e.stopPropagation(); onChange(""); }} onKeyDown={(e) => { if (e.key === "Enter") { e.stopPropagation(); onChange(""); } }}>
            <X size={13} />
          </span>
        )}
      </button>

      {open && (
        <div ref={pop} className="drp-pop dp-pop" role="dialog" dir={rtl ? "rtl" : "ltr"} style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: "hidden" }}>
          <div className="drp-main">
            <div className="drp-nav">
              <button type="button" onClick={() => go(-12)} aria-label={tr("Previous year", "السنة السابقة")}><PrevY size={15} /></button>
              <button type="button" onClick={() => go(-1)} aria-label={tr("Previous month", "الشهر السابق")}><Prev size={15} /></button>
              <strong className="dp-title">{first.toLocaleDateString(locale, { month: "long", year: "numeric" })}</strong>
              <button type="button" onClick={() => go(1)} aria-label={tr("Next month", "الشهر التالي")}><Next size={15} /></button>
              <button type="button" onClick={() => go(12)} aria-label={tr("Next year", "السنة التالية")}><NextY size={15} /></button>
            </div>
            <div className="drp-grid dp-grid">
              {weekdays.map((w, i) => <span key={i} className="drp-wd">{w}</span>)}
              {cells.map((d, i) => {
                if (!d) return <span key={i} />;
                const s = iso(d);
                return (
                  <button
                    key={i}
                    type="button"
                    disabled={blocked(s)}
                    className={`drp-day dp-day${s === v ? " start end" : ""}${s === iso(today) ? " today" : ""}`}
                    onClick={() => pick(s)}
                  >
                    {d.getDate()}
                  </button>
                );
              })}
            </div>
            <div className="dp-foot">
              <button type="button" disabled={blocked(iso(today))} onClick={() => pick(iso(today))}>{tr("Today", "اليوم")}</button>
              <button type="button" disabled={blocked(iso(addDays(today, -1)))} onClick={() => pick(iso(addDays(today, -1)))}>{tr("Yesterday", "أمس")}</button>
              <button type="button" className="dp-clear" onClick={() => pick("")}>{tr("Clear", "مسح")}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
