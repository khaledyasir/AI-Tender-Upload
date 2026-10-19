import { Children, isValidElement, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import "./select.css";

/* Drop-in replacement for <select>: same <option> children and an onChange that still
   reads e.target.value, but the list is our own styled panel instead of the browser's. */

type Opt = { value: string; label: string; disabled?: boolean };

const labelOf = (n: ReactNode): string =>
  n == null || typeof n === "boolean" ? "" : Array.isArray(n) ? n.map(labelOf).join("") : isValidElement(n) ? labelOf((n.props as { children?: ReactNode }).children) : String(n);

type Props = {
  value: string | number;
  onChange?: (e: { target: { value: string } }) => void;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  title?: string;
  "data-field"?: string;
};

export function Select({ value, onChange, children, className = "", disabled, title, "data-field": dataField }: Props) {
  const opts: Opt[] = Children.toArray(children).filter(isValidElement).map((c) => {
    const pr = c.props as { value?: string | number; children?: ReactNode; disabled?: boolean };
    const label = labelOf(pr.children);
    return { value: String(pr.value ?? label), label, disabled: pr.disabled };
  });
  const cur = String(value);
  const selIdx = opts.findIndex((o) => o.value === cur);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; minWidth: number; maxHeight: number; dir: string } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const place = () => {
    const el = trigger.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const pad = 8;
    const below = window.innerHeight - r.bottom - pad;
    const above = r.top - pad;
    const up = below < 200 && above > below;
    const w = Math.max(r.width, 150);
    setPos({
      left: Math.max(pad, Math.min(r.left, window.innerWidth - w - pad)),
      minWidth: r.width,
      maxHeight: Math.min(300, up ? above : below),
      dir: getComputedStyle(el).direction,
      ...(up ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
    });
  };

  useLayoutEffect(() => { if (open) place(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!trigger.current?.contains(t) && !panel.current?.contains(t)) setOpen(false);
    };
    const scroll = (e: Event) => { if (!panel.current?.contains(e.target as Node)) setOpen(false); };
    const close = () => setOpen(false);
    document.addEventListener("mousedown", down);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", down);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  // keep the highlighted row in view while arrowing
  useEffect(() => {
    if (open) panel.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open, pos]);

  const openList = () => { setActive(Math.max(0, selIdx)); setPos(null); setOpen(true); };
  const pick = (o: Opt) => {
    if (o.disabled) return;
    setOpen(false);
    trigger.current?.focus();
    if (o.value !== cur) onChange?.({ target: { value: o.value } });
  };
  const step = (d: number) => {
    let i = active;
    for (let n = 0; n < opts.length; n++) { i = (i + d + opts.length) % opts.length; if (!opts[i].disabled) break; }
    setActive(i);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); open ? step(e.key === "ArrowDown" ? 1 : -1) : openList(); return; }
    if (e.key === "Home" && open) { e.preventDefault(); setActive(0); return; }
    if (e.key === "End" && open) { e.preventDefault(); setActive(opts.length - 1); return; }
    if ((e.key === "Enter" || e.key === " ") ) {
      e.preventDefault();
      if (open) { if (opts[active]) pick(opts[active]); } else openList();
    }
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        title={title}
        disabled={disabled}
        data-field={dataField}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`sel ${className}${open ? " sel-open" : ""}`}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKey}
      >
        <span className="sel-label">{opts[selIdx]?.label ?? ""}</span>
        <ChevronDown size={14} className="sel-chev" />
      </button>
      {open && createPortal(
        <div
          ref={panel}
          role="listbox"
          dir={pos?.dir}
          className="sel-panel"
          style={pos ? { top: pos.top, bottom: pos.bottom, left: pos.left, minWidth: pos.minWidth, maxHeight: pos.maxHeight } : { visibility: "hidden", top: 0, left: 0 }}
        >
          {opts.map((o, i) => (
            <div
              key={o.value + i}
              role="option"
              aria-selected={o.value === cur}
              data-i={i}
              className={`sel-opt${i === active ? " active" : ""}${o.value === cur ? " chosen" : ""}${o.disabled ? " off" : ""}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(o)}
            >
              <span>{o.label}</span>
              {o.value === cur && <Check size={14} />}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
