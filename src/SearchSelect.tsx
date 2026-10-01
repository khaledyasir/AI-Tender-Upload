import { useEffect, useRef, useState } from "react";
import { ChevronDown, Check, Plus, Search, X } from "lucide-react";
import { FloatingPanel } from "./FloatingPanel";

/* A searchable single-select dropdown for long lists (8k publishers, portals).
   Options come from `search(query)` — a server type-ahead for publishers, a local
   filter for the short lists — so nothing big is ever loaded up front.
   Reuses the .cat-tree-* look so it matches the category picker. */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type SearchItem = { id: number; primary: string; secondary?: string; badge?: string; data?: any };

type Props = {
  value: number; // selected id, 0 = none
  label: string; // text to show for the current value (or the unmatched text when value = 0)
  placeholder: string;
  language: "en" | "ar";
  search: (query: string) => Promise<SearchItem[]>;
  onPick: (item: SearchItem) => void;
  /** Offer "use “typed text” as new" at the bottom (e.g. a publisher not in the list). */
  onNew?: (query: string) => void;
  /** Wording for the onNew row (defaults to the publisher wording). */
  newText?: (typed: string) => { primary: string; secondary: string };
  /** Search box pre-fill when opened (e.g. the AI's unmatched name, so suggestions show first). */
  initialQuery?: string;
  invalid?: boolean;
  dataField?: string;
  disabled?: boolean;
};

const text = (language: "en" | "ar", en: string, ar: string) => (language === "ar" ? ar : en);

export function SearchSelect({
  value, label, placeholder, language, search, onPick, onNew, newText, initialQuery = "", invalid, dataField, disabled,
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<SearchItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null); // the panel lives in <body> (portal), outside `ref`
  const seq = useRef(0); // drop out-of-order responses

  useEffect(() => {
    const h = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current && !ref.current.contains(t) && !panelRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  // Debounced type-ahead.
  useEffect(() => {
    if (!open) return;
    const mine = ++seq.current;
    setBusy(true);
    const t = setTimeout(() => {
      search(query)
        .then((r) => mine === seq.current && (setItems(r), setActive(0)))
        .catch(() => mine === seq.current && setItems([]))
        .finally(() => mine === seq.current && setBusy(false));
    }, query ? 180 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query]);

  const openPanel = () => {
    if (disabled) return;
    setQuery(value ? "" : initialQuery);
    setOpen(true);
  };
  const pick = (item: SearchItem) => {
    onPick(item);
    setOpen(false);
  };
  const typed = query.trim();
  const hasNew = !!(onNew && typed);
  const newIdx = items.length;
  const rows = items.length + (hasNew ? 1 : 0);
  const nt = newText?.(typed) ?? {
    primary: text(language, `Use “${typed}” as a new one`, `استخدام «${typed}» كجهة جديدة`),
    secondary: text(language, "Not in the TenderJo list — added as pending", "غير موجودة في قائمة تندرجو — تُضاف كمعلّقة"),
  };

  const onKey = (e: React.KeyboardEvent) => {
    // Esc closes only this dropdown — not the review popup behind it (which also listens for Esc).
    if (e.key === "Escape") { e.stopPropagation(); setOpen(false); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, rows - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (active < items.length) pick(items[active]);
      else if (hasNew && active === newIdx) { onNew!(typed); setOpen(false); }
    }
  };

  return (
    <div className="cat-tree-wrap" ref={ref}>
      <button
        type="button"
        data-field={dataField}
        title={label || undefined}
        disabled={disabled}
        className={`cat-tree-trigger${open ? " cat-tree-trigger-open" : ""}${invalid ? " ss-invalid" : ""}`}
        onClick={() => (open ? setOpen(false) : openPanel())}
      >
        <span className="cat-tree-trigger-label" dir="auto" style={label ? undefined : { color: "#9ab0b0", fontWeight: 500 }}>
          {label || placeholder}
        </span>
        <ChevronDown size={13} className={`cat-tree-chevron${open ? " cat-tree-chevron-up" : ""}`} />
      </button>

      {open && (
        <FloatingPanel anchor={ref} panelRef={panelRef}>
          <div className="cat-tree-search">
            <Search size={12} className="cat-tree-search-ico" />
            <input
              autoFocus
              type="text"
              dir="auto"
              placeholder={text(language, "Search by Arabic or English name…", "ابحث بالاسم العربي أو الإنجليزي…")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onKey}
            />
            {query && (
              <button type="button" className="cat-tree-search-clear" onClick={() => setQuery("")}>
                <X size={12} />
              </button>
            )}
          </div>
          <div className="cat-tree-list">
            {items.map((it, i) => (
              <button
                key={it.id}
                type="button"
                className={`ss-row${i === active ? " ss-row-active" : ""}${it.id === value ? " cat-tree-selected" : ""}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(it)}
              >
                <span className="ss-row-name">
                  <span dir="auto">{it.primary}</span>
                  {it.secondary && <span className="cat-tree-sub-en" dir="auto">{it.secondary}</span>}
                </span>
                {it.badge && <span className="ss-badge">{it.badge}</span>}
                {it.id === value && <Check size={12} className="cat-tree-check" />}
              </button>
            ))}
            {!items.length && (
              <div className="ss-empty">
                {busy ? text(language, "Searching…", "جارٍ البحث…") : text(language, "No matches", "لا توجد نتائج")}
              </div>
            )}
            {hasNew && (
              <button
                type="button"
                className={`ss-row ss-row-new${active === newIdx ? " ss-row-active" : ""}`}
                onMouseEnter={() => setActive(newIdx)}
                onClick={() => { onNew!(typed); setOpen(false); }}
              >
                <Plus size={13} />
                <span className="ss-row-name">
                  <span dir="auto">{nt.primary}</span>
                  <span className="cat-tree-sub-en">{nt.secondary}</span>
                </span>
              </button>
            )}
          </div>
        </FloatingPanel>
      )}
    </div>
  );
}
