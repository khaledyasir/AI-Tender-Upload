import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { text } from "./lib";

// A flexible date-range picker: presets on the side, a two-month calendar you click
// through (start, then end), typed From/To inputs and a "Last N days" box. Values are
// local-calendar ISO strings (YYYY-MM-DD); "" = open-ended. No external dependency.

type Lang = "en" | "ar";

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s: string) => {
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfMonth = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
const addMonths = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth() + n, 1);

type Preset = { en: string; ar: string; range: (today: Date) => [Date, Date] };
const PRESETS: Preset[] = [
  { en: "Today", ar: "اليوم", range: (t) => [t, t] },
  { en: "Yesterday", ar: "أمس", range: (t) => [addDays(t, -1), addDays(t, -1)] },
  { en: "Last 7 days", ar: "آخر ٧ أيام", range: (t) => [addDays(t, -6), t] },
  { en: "Last 30 days", ar: "آخر ٣٠ يوماً", range: (t) => [addDays(t, -29), t] },
  { en: "This week", ar: "هذا الأسبوع", range: (t) => [addDays(t, -t.getDay()), addDays(t, 6 - t.getDay())] },
  { en: "This month", ar: "هذا الشهر", range: (t) => [startOfMonth(t), new Date(t.getFullYear(), t.getMonth() + 1, 0)] },
  { en: "Last month", ar: "الشهر الماضي", range: (t) => [addMonths(t, -1), new Date(t.getFullYear(), t.getMonth(), 0)] },
  { en: "Next 7 days", ar: "الأيام ٧ القادمة", range: (t) => [t, addDays(t, 6)] },
  { en: "Next 30 days", ar: "الأيام ٣٠ القادمة", range: (t) => [t, addDays(t, 29)] },
];

// When picking tenders by publish date, "Yesterday" should also bring in today's: a tender published
// this morning is newer than yesterday, not outside it. Opt in with `yesterdayThroughToday`.
const presetsFor = (throughToday: boolean): Preset[] =>
  throughToday
    ? PRESETS.map((p) => (p.en === "Yesterday" ? { en: "Yesterday & today", ar: "أمس واليوم", range: (t: Date) => [addDays(t, -1), t] as [Date, Date] } : p))
    : PRESETS;

/** Human label for a range — a preset name when it matches one, otherwise the dates. */
export function describeRange(from: string, to: string, language: Lang, throughToday = false) {
  if (!from && !to) return "";
  const today = new Date(); today.setHours(0, 0, 0, 0);
  for (const p of presetsFor(throughToday)) {
    const [a, b] = p.range(today);
    if (iso(a) === from && iso(b) === to) return text(language, p.en, p.ar);
  }
  const fmt = (s: string) => {
    const d = parse(s);
    return d ? d.toLocaleDateString(language === "ar" ? "ar" : "en-GB", { day: "numeric", month: "short", year: "numeric" }) : "…";
  };
  return from && from === to ? fmt(from) : `${fmt(from)} → ${fmt(to)}`;
}

export function DateRangePicker({ from, to, onChange, language, label, icon, align = "start", yesterdayThroughToday = false }: {
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
  language: Lang;
  label?: string;
  icon?: React.ReactNode;
  align?: "start" | "end";
  yesterdayThroughToday?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(from);
  const [draftTo, setDraftTo] = useState(to);
  const [picking, setPicking] = useState<"end" | null>(null); // after the first click we wait for the end date
  const [hover, setHover] = useState("");
  const [month, setMonth] = useState(() => startOfMonth(parse(from) ?? new Date()));
  const [lastN, setLastN] = useState("14");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [oneMonth, setOneMonth] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    // The popup is position:fixed, so scrolling the page would leave it floating — close instead.
    const onScroll = (e: Event) => { if (!pop.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    const onResize = () => setOpen(false);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  // Place the popup under (or above) the trigger and keep ALL of it on screen.
  useLayoutEffect(() => {
    if (!open || !trigger.current || !pop.current) return;
    const t = trigger.current.getBoundingClientRect();
    const p = pop.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const m = 8;
    let left = align === "end" ? t.right - p.width : t.left;
    left = Math.max(m, Math.min(left, vw - p.width - m));
    let top = t.bottom + 6;
    if (top + p.height > vh - m) top = t.top - p.height - 6 >= m ? t.top - p.height - 6 : Math.max(m, vh - p.height - m);
    setPos({ top, left });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, oneMonth, month, picking]);

  const openPicker = () => {
    setDraftFrom(from); setDraftTo(to); setPicking(null); setHover("");
    setMonth(startOfMonth(parse(from) ?? new Date()));
    setOneMonth(window.innerWidth < 760);
    setPos(null);
    setOpen(true);
  };
  const commit = (f: string, t: string) => { onChange(f, t); setOpen(false); };

  const today = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }, []);
  const locale = language === "ar" ? "ar" : "en-GB";
  const weekdayLabels = useMemo(() => {
    const sun = new Date(2024, 0, 7); // a Sunday
    return Array.from({ length: 7 }, (_, i) => addDays(sun, i).toLocaleDateString(locale, { weekday: "narrow" }));
  }, [locale]);

  const clickDay = (d: Date) => {
    const s = iso(d);
    if (picking === "end" && draftFrom) {
      const [a, b] = s < draftFrom ? [s, draftFrom] : [draftFrom, s];
      setDraftFrom(a); setDraftTo(b); setPicking(null); setHover("");
    } else {
      setDraftFrom(s); setDraftTo(""); setPicking("end");
    }
  };

  // While choosing the end date the hovered day previews the range.
  const rangeA = draftFrom;
  const rangeB = picking === "end" && hover ? hover : draftTo;
  const [lo, hi] = rangeA && rangeB && rangeB < rangeA ? [rangeB, rangeA] : [rangeA, rangeB];

  const renderMonth = (m: Date) => {
    const first = startOfMonth(m);
    const lead = first.getDay();
    const days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    const cells: (Date | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => new Date(m.getFullYear(), m.getMonth(), i + 1))];
    return (
      <div className="drp-month" key={iso(first)}>
        <div className="drp-month-title">{first.toLocaleDateString(locale, { month: "long", year: "numeric" })}</div>
        <div className="drp-grid">
          {weekdayLabels.map((w, i) => <span key={i} className="drp-wd">{w}</span>)}
          {cells.map((d, i) => {
            if (!d) return <span key={i} />;
            const s = iso(d);
            const isStart = s === lo;
            const isEnd = s === (hi || lo);
            const inRange = !!lo && !!hi && s > lo && s < hi;
            return (
              <button
                key={i}
                type="button"
                className={`drp-day${isStart ? " start" : ""}${isEnd ? " end" : ""}${inRange ? " in" : ""}${s === iso(today) ? " today" : ""}`}
                onClick={() => clickDay(d)}
                onMouseEnter={() => picking === "end" && setHover(s)}
              >
                {d.getDate()}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const active = !!(from || to);
  const summary = describeRange(from, to, language, yesterdayThroughToday);
  const rtl = language === "ar";

  return (
    <div className="drp" ref={root}>
      <button ref={trigger} type="button" className={`drp-trigger${active ? " on" : ""}`} onClick={() => (open ? setOpen(false) : openPicker())} aria-haspopup="dialog" aria-expanded={open}>
        {icon ?? <CalendarDays size={15} />}
        <span className="drp-trigger-text">
          {label && <small>{label}</small>}
          <b>{summary || text(language, "Any date", "أي تاريخ")}</b>
        </span>
        {active && (
          <span
            role="button"
            tabIndex={0}
            className="drp-clear"
            title={text(language, "Clear", "مسح")}
            onClick={(e) => { e.stopPropagation(); onChange("", ""); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.stopPropagation(); onChange("", ""); } }}
          >
            <X size={13} />
          </span>
        )}
      </button>

      {open && (
        <div
          ref={pop}
          className="drp-pop"
          role="dialog"
          dir={rtl ? "rtl" : "ltr"}
          style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: "hidden" }}
        >
          <div className="drp-presets">
            {presetsFor(yesterdayThroughToday).map((p) => {
              const [a, b] = p.range(today);
              return (
                <button key={p.en} type="button" className={iso(a) === from && iso(b) === to ? "on" : ""} onClick={() => commit(iso(a), iso(b))}>
                  {text(language, p.en, p.ar)}
                </button>
              );
            })}
            <div className="drp-lastn">
              <span>{text(language, "Last", "آخر")}</span>
              <input type="number" min={1} max={3650} value={lastN} onChange={(e) => setLastN(e.target.value)} />
              <span>{text(language, "days", "يوماً")}</span>
              <button type="button" onClick={() => { const n = Math.max(1, Math.min(3650, parseInt(lastN, 10) || 1)); commit(iso(addDays(today, -(n - 1))), iso(today)); }}>
                {text(language, "Go", "تطبيق")}
              </button>
            </div>
            <button type="button" className="drp-any" onClick={() => commit("", "")}>{text(language, "Any date", "أي تاريخ")}</button>
          </div>
          <div className="drp-main">
            <div className="drp-nav">
              <button type="button" onClick={() => setMonth(addMonths(month, -1))} aria-label={text(language, "Previous month", "الشهر السابق")}>
                {rtl ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
              </button>
              <button type="button" className="drp-today" onClick={() => setMonth(startOfMonth(today))}>{text(language, "Today", "اليوم")}</button>
              <button type="button" onClick={() => setMonth(addMonths(month, 1))} aria-label={text(language, "Next month", "الشهر التالي")}>
                {rtl ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
              </button>
            </div>
            <div className="drp-months">{renderMonth(month)}{!oneMonth && renderMonth(addMonths(month, 1))}</div>
            <div className="drp-foot">
              <input type="date" value={draftFrom} onChange={(e) => { setDraftFrom(e.target.value); setPicking(null); }} aria-label={text(language, "From", "من")} />
              <ArrowRight size={14} className="drp-arrow" />
              <input type="date" value={draftTo} min={draftFrom || undefined} onChange={(e) => { setDraftTo(e.target.value); setPicking(null); }} aria-label={text(language, "To", "إلى")} />
              <button
                type="button"
                className="drp-apply"
                disabled={!draftFrom && !draftTo}
                onClick={() => commit(draftFrom, draftTo || draftFrom)}
              >
                {text(language, "Apply", "تطبيق")}
              </button>
            </div>
            {picking === "end" && <p className="drp-hint">{text(language, "Now click the end date", "انقر الآن على تاريخ النهاية")}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
