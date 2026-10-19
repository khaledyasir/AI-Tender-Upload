import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, FolderTree, Check, X, Search } from "lucide-react";
import categoryRows from "../shared/category-tree.json";
import { FloatingPanel } from "./FloatingPanel";

/* ─── Types ──────────────────────────────────────────────────────────────────── */
export type SubCategory  = { id: number; nameEn: string; nameAr: string };
export type ParentCategory = { id: number; nameEn: string; nameAr: string; subs: SubCategory[] };

/* ─── Full category tree (28 parents + subs, LIVE TENDERGlobal ids) ─────────────
   Built from the shared flat list in shared/category-tree.json (converted from the
   live CMS_Category table) so this UI and the DB `categories` seed can never
   drift. Re-run npm run db:convert-live to refresh the taxonomy. */
type CatRow = { id: number; nameEn: string; nameAr: string; parentId: number };
export const categoryTree: ParentCategory[] = (categoryRows as CatRow[])
  .filter((r) => r.parentId === 0)
  .map((p) => ({
    id: p.id,
    nameEn: p.nameEn,
    nameAr: p.nameAr,
    subs: (categoryRows as CatRow[])
      .filter((r) => r.parentId === p.id)
      .map((s) => ({ id: s.id, nameEn: s.nameEn, nameAr: s.nameAr })),
  }));


/* ─── Helpers ────────────────────────────────────────────────────────────────── */

export function getCategoryLabel(id: number, lang: "en" | "ar"): string {
  for (const parent of categoryTree) {
    if (parent.id === id) return lang === "ar" ? parent.nameAr : parent.nameEn;
    for (const sub of parent.subs) {
      if (sub.id === id) return lang === "ar" ? sub.nameAr : sub.nameEn;
    }
  }
  return `#${id}`;
}

export function getParentId(subId: number): number {
  for (const parent of categoryTree) {
    if (parent.id === subId) return subId;
    for (const sub of parent.subs) {
      if (sub.id === subId) return parent.id;
    }
  }
  return subId;
}

/* ─── Component ──────────────────────────────────────────────────────────────── */

type Props = {
  value: number;
  onChange: (id: number) => void;
  language: "en" | "ar";
  /** Multi mode: ids already chosen. Clicking a row calls onChange(id) to toggle it and the panel stays open. */
  selected?: number[];
  full?: boolean; // multi mode: the cap is reached, the trigger says so, rows can still be un-toggled
};

export function CategoryTreeSelect({ value, onChange, language, selected, full }: Props) {
  const multi = !!selected;
  const [open, setOpen]     = useState(false);
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set([getParentId(value)]));
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null); // the panel is portaled to <body>

  // Close on outside click
  useEffect(() => {
    const h = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current && !ref.current.contains(t) && !panelRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  // Auto-expand parent when value changes
  useEffect(() => {
    setExpanded((p) => new Set([...p, getParentId(value)]));
  }, [value]);

  const q = search.trim().toLowerCase();

  const select = (id: number) => {
    onChange(id);
    if (multi) return; // keep the panel open to pick several
    setOpen(false);
    setSearch("");
  };

  const toggle = (id: number) =>
    setExpanded((p) => {
      const n = new Set(p);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  /* Determine which sub is selected and the parent label breadcrumb */
  const selectedLabel = multi
    ? full
      ? language === "ar" ? "بلغت الحد الأقصى (10)" : "Maximum of 10 reached"
      : language === "ar" ? "إضافة فئة…" : "Add a category…"
    : value ? getCategoryLabel(value, language) : language === "ar" ? "اختر فئة" : "Pick a category";
  const parentOfSelected = getParentId(value);
  const parentLabel = !multi && value && value !== parentOfSelected
    ? getCategoryLabel(parentOfSelected, language)
    : null;

  return (
    <div className="cat-tree-wrap" ref={ref}>
      {/* Trigger */}
      <button
        type="button"
        className={`cat-tree-trigger${open ? " cat-tree-trigger-open" : ""}`}
        onClick={() => setOpen((o) => !o)}
      >
        <FolderTree size={13} />
        <span className="cat-tree-trigger-label">
          {parentLabel && <span className="cat-tree-breadcrumb">{parentLabel} › </span>}
          {selectedLabel}
        </span>
        <ChevronDown size={13} className={`cat-tree-chevron${open ? " cat-tree-chevron-up" : ""}`} />
      </button>

      {/* Dropdown */}
      {open && (
        <FloatingPanel anchor={ref} panelRef={panelRef}>
          {/* Search */}
          <div className="cat-tree-search">
            <Search size={12} className="cat-tree-search-ico" />
            <input
              autoFocus
              type="text"
              placeholder={language === "ar" ? "ابحث عن فئة أو فئة فرعية..." : "Search category or subcategory..."}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                // Esc closes only this dropdown, not the review popup behind it.
                if (e.key === "Escape") { e.stopPropagation(); setOpen(false); }
              }}
            />
            {search && (
              <button type="button" className="cat-tree-search-clear" onClick={() => setSearch("")}>
                <X size={12} />
              </button>
            )}
          </div>

          <div className="cat-tree-list">
            {categoryTree.map((parent, idx) => {
              if (multi && parent.id === 22) return null; // "Miscellaneous" is not a valid answer for a published tender
              const matchedSubs = q
                ? parent.subs.filter(
                    (s) => s.nameEn.toLowerCase().includes(q) || s.nameAr.includes(q)
                  )
                : parent.subs;

              const parentHits = !q || parent.nameEn.toLowerCase().includes(q) || parent.nameAr.includes(q);
              if (!parentHits && matchedSubs.length === 0) return null;

              // Force expand when searching and there are sub-matches
              const isExpanded = expanded.has(parent.id) || (q.length > 0 && matchedSubs.length > 0);
              const subsToShow = q ? matchedSubs : parent.subs;

              return (
                <div key={parent.id} className="cat-tree-parent">
                  {/* Parent row, clicking toggles expand only */}
                  <button
                    type="button"
                    className="cat-tree-parent-row"
                    onClick={() => toggle(parent.id)}
                  >
                    <span className="cat-tree-parent-num">{idx + 1}</span>
                    <span className="cat-tree-name">
                      <span className="cat-tree-name-ar" dir="rtl">{parent.nameAr}</span>
                      <span className="cat-tree-name-en">{parent.nameEn}</span>
                    </span>
                    <span className="cat-tree-sub-count">{parent.subs.length}</span>
                    <span className={`cat-tree-expand-ico${isExpanded ? " open" : ""}`}>
                      {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    </span>
                  </button>

                  {/* Subcategory rows */}
                  {isExpanded && (
                    <div className="cat-tree-subs">
                      {subsToShow.map((sub) => {
                        const sel = multi ? selected!.includes(sub.id) : value === sub.id;
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            className={`cat-tree-sub-row${sel ? " cat-tree-selected" : ""}`}
                            onClick={() => select(sub.id)}
                          >
                            <span className="cat-tree-sub-dot" />
                            <span className="cat-tree-sub-name">
                              <span dir="rtl">{sub.nameAr}</span>
                              <span className="cat-tree-sub-en">{sub.nameEn}</span>
                            </span>
                            {sel && <Check size={12} className="cat-tree-check" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </FloatingPanel>
      )}
    </div>
  );
}

/* ─── Multi-select: 1..10 categories as removable chips (PDF: max 10 per tender) ── */
export const MAX_CATEGORIES = 10;

export function CategoryMultiSelect({
  ids, onChange, language,
}: { ids: number[]; onChange: (ids: number[]) => void; language: "en" | "ar" }) {
  const toggle = (id: number) =>
    onChange(ids.includes(id) ? ids.filter((c) => c !== id) : ids.length >= MAX_CATEGORIES ? ids : [...ids, id]);
  return (
    <div>
      {ids.length > 0 && (
        <div className="cat-chips">
          {ids.map((id, i) => (
            <span
              key={id}
              className={`cat-chip${i === 0 ? " cat-chip-primary" : ""}`}
              title={i === 0 ? (language === "ar" ? "الفئة الأساسية" : "Primary category") : undefined}
            >
              <span dir="auto">{getCategoryLabel(id, language)}</span>
              <button type="button" onClick={() => toggle(id)} aria-label="remove"><X size={11} /></button>
            </span>
          ))}
          <span className="cat-chip-count">{ids.length}/{MAX_CATEGORIES}</span>
        </div>
      )}
      <CategoryTreeSelect value={0} onChange={toggle} language={language} selected={ids} full={ids.length >= MAX_CATEGORIES} />
    </div>
  );
}
