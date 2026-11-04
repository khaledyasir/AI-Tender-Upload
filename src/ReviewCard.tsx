import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Award, CheckCircle2, Globe2, Eye, Pencil, FileText, Image as ImageIcon, Layers, Loader, Wand2, Paperclip, Send, Trash2, UploadCloud, X } from "lucide-react";
import { Select } from "./Select";
import { FlagButton } from "./FlagButton";
import { DatePicker } from "./DatePicker";
import { SearchSelect, type SearchItem } from "./SearchSelect";
import { CategoryMultiSelect, getCategoryLabel, getParentId } from "./CategoryTreeSelect";
import { cleanTitle, friendlyError, problemText, HARD_FIELDS, TENDER_STATUSES, text, type AdType, type EntityRow, type Tender } from "./lib";

export type ViewItem = { url: string; kind: "image" | "pdf" | "other"; label: string };

type Props = {
  t: Tender;
  language: "en" | "ar";
  canWrite: boolean;
  isAdmin: boolean;
  dup: boolean;
  adTypes: AdType[];
  missing: { key: keyof Tender; en: string; ar: string }[];
  items: ViewItem[];
  sourceNode: ReactNode;
  searchEntities: (q: string) => Promise<SearchItem[]>;
  onEdit: (field: string, value: string | string[]) => void;
  onPatch: (patch: Partial<Tender>) => void;
  onCategories: (ids: number[]) => void;
  onPreview: (url: string) => void;
  onPublish: () => Promise<boolean>;
  onCancel: () => void;
  onDelete: () => void;
  publishing: boolean;
  approved?: boolean;
  selected: boolean;
  onSelect: () => void;
};

// Hover label so every box says what it is, even after it has been filled in.
const Tip = ({ tip, children, className = "" }: { tip: string; children: ReactNode; className?: string }) => (
  <div className={`rv-tip ${className}`} data-tip={tip}>{children}</div>
);

/** One pending tender, always editable. Layout: info | fields | dates | attachments, publish rail on the far side. */
export function ReviewCard(p: Props) {
  const { t, language, canWrite, missing } = p;
  const ready = missing.length === 0;
  const approved = !!p.approved;
  const [editing, setEditing] = useState(false); // approved cards are locked until Edit is pressed
  const [warnOpen, setWarnOpen] = useState(false);
  const warnBtn = useRef<HTMLButtonElement>(null);
  const warnPop = useRef<HTMLDivElement>(null);
  const [warnPos, setWarnPos] = useState<{ top: number; left: number } | null>(null);
  // The missing-fields message is placed next to its button (never inside the card, where a neighbouring column could
  // cover it), grows towards the reading direction, and is kept fully on screen.
  useLayoutEffect(() => {
    if (!warnOpen || !warnBtn.current || !warnPop.current) { setWarnPos(null); return; }
    const b = warnBtn.current.getBoundingClientRect();
    const w = warnPop.current.offsetWidth, h = warnPop.current.offsetHeight, m = 8;
    const rtl = getComputedStyle(warnBtn.current).direction === "rtl";
    let left = rtl ? b.right - w : b.left;
    left = Math.max(m, Math.min(left, window.innerWidth - w - m));
    let top = b.bottom + 6;
    if (top + h > window.innerHeight - m) top = Math.max(m, b.top - h - 6);
    setWarnPos({ top, left });
  }, [warnOpen, missing.length]);
  useEffect(() => {
    if (!warnOpen) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!warnBtn.current?.contains(t) && !warnPop.current?.contains(t)) setWarnOpen(false);
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setWarnOpen(false); };
    const close = () => setWarnOpen(false);
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close); };
  }, [warnOpen]);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [cleaned, setCleaned] = useState<"" | "done" | "same">("");
  const root = useRef<HTMLElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const tr = (en: string, ar: string) => text(language, en, ar);
  const set = (field: string) => (e: { target: { value: string } }) => p.onEdit(field, e.target.value);

  const upload = async (list: FileList | File[]) => {
    const ok = Array.from(list).filter((f) => /^image\/(jpeg|png|webp|gif)$/.test(f.type) || f.type === "application/pdf");
    if (!ok.length) { setErr(tr("Use an image (JPG/PNG/WEBP) or PDF", "استخدم صورة (JPG/PNG/WEBP) أو PDF")); return; }
    setBusy(true); setErr("");
    try {
      const urls: string[] = [];
      for (const file of ok) {
        const body = new FormData();
        body.append("file", file);
        body.append("country", t.country);
        const res = await fetch("/api/upload-attachment", { method: "POST", body });
        const d = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
        if (!res.ok || !d.url) throw new Error(problemText(res.status, d.error, language));
        urls.push(d.url);
      }
      p.onEdit("attachmentUrls", [...(t.attachmentUrls ?? []), ...urls]);
    } catch (e) {
      setErr(friendlyError(e, language, "The upload did not work. Please try again.", "لم ينجح الرفع. حاول مرة أخرى."));
    } finally {
      setBusy(false);
    }
  };

  // Tidy both titles. Says so when there was nothing to fix, so the click never feels ignored.
  const cleanTitles = () => {
    const ar = cleanTitle(t.tndrNameAr), en = cleanTitle(t.tndrNameEn);
    const changed = ar !== t.tndrNameAr || en !== t.tndrNameEn;
    if (changed) p.onPatch({ tndrNameAr: ar, tndrNameEn: en });
    setCleaned(changed ? "done" : "same");
    setTimeout(() => setCleaned(""), 1800);
  };

  const jump = (key: string) => {
    setWarnOpen(false);
    const el = root.current?.querySelector<HTMLElement>(`[data-field="${key}"]`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.focus();
  };

  const descField = t.descriptionAr?.trim() || !t.descriptionEn?.trim() ? "descriptionAr" : "descriptionEn";
  const sectors = Array.from(new Set(t.categoryIds.map(getParentId)));
  const editable = canWrite && (!approved || editing);
  const disabled = !editable;
  // "احالة": the notice is an award, not a tender. The notice type is then fixed and the type/status boxes are locked.
  const AWARD_ID = 51;
  const isAward = t.adTypeId === AWARD_ID || t.adTypeId === 50;
  const lockedByAward = disabled || isAward;
  // scraped links are untrusted: only http(s) may become a clickable href (blocks javascript:, data:)
  const safeUrl = (() => { try { const u = new URL(t.sourceUrl ?? ""); return u.protocol === "http:" || u.protocol === "https:" ? u.href : null; } catch { return null; } })();

  return (
    <article ref={root} className={`rv-card${p.selected ? " rv-card--picked" : ""}${approved ? (editing ? "" : " rv-card--ready") : ready ? " rv-card--ready" : ""}`}>
      <div className="rv-side">
        {canWrite && <input type="checkbox" className="rv-pick" checked={p.selected} onChange={p.onSelect} aria-label={tr("Select this tender", "تحديد هذا العطاء")} />}
        {p.dup && <span className="rv-dup" title={tr("Looks like another tender already on file", "يبدو مطابقاً لعطاء آخر موجود")}>{tr("Duplicate", "مكرر")}</span>}
        {!ready && !approved && (
          <button ref={warnBtn} type="button" className="rv-warn" onClick={() => setWarnOpen((o) => !o)} title={tr("Fields still empty", "حقول فارغة")} aria-expanded={warnOpen}>
            <AlertCircle size={16} />
          </button>
        )}
        {warnOpen && createPortal(
          <div ref={warnPop} className="rv-warn-pop" dir={language === "ar" ? "rtl" : "ltr"} style={warnPos ? { top: warnPos.top, left: warnPos.left } : { visibility: "hidden", top: 0, left: 0 }}>
            <strong>{tr("Still empty", "حقول فارغة")}</strong>
            <ul>
              {missing.map((f) => (
                <li key={String(f.key)}>
                  <button type="button" onClick={() => jump(String(f.key === "descriptionAr" ? "description" : f.key))}>{text(language, f.en, f.ar)}</button>
                  {!HARD_FIELDS.has(String(f.key)) && editable && (
                    <button type="button" className="field-waive" onClick={() => p.onEdit(String(f.key), "N/A")}>{tr("N/A", "غير مطلوب")}</button>
                  )}
                </li>
              ))}
            </ul>
          </div>,
          document.body,
        )}
        {canWrite && t.id > 0 && <FlagButton tenderId={t.id} language={language} />}
        {p.isAdmin && (
          <button type="button" className="rv-trash" onClick={p.onDelete} title={tr("Delete this tender", "حذف هذا العطاء")}>
            <Trash2 size={15} />
          </button>
        )}
      </div>

      <div className="rv-info">
        <Tip tip={tr("Tender name (Arabic)", "اسم العطاء (عربي)")}><textarea className="rv-input" rows={2} dir="rtl" disabled={disabled} data-field="tndrNameAr" placeholder="اسم العطاء (عربي)" value={t.tndrNameAr} onChange={set("tndrNameAr")} /></Tip>
        <Tip tip={tr("Tender name (English)", "اسم العطاء (إنجليزي)")}><textarea className="rv-input" rows={2} dir="ltr" disabled={disabled} data-field="tndrNameEn" placeholder="Tender name (English)" value={t.tndrNameEn} onChange={set("tndrNameEn")} /></Tip>
        <div className="rv-tools">
          <button type="button" className={`rv-award${isAward ? " on" : ""}`} disabled={disabled} aria-pressed={isAward} onClick={() => p.onEdit("adTypeId", isAward ? "0" : String(AWARD_ID))} title={isAward ? tr("This is an award notice. Press to make it a normal tender again.", "هذا إعلان إحالة. اضغط لإعادته عطاءً عادياً.") : tr("Mark this announcement as an award (احالة), not a tender. Notice type and status get locked.", "حدّد هذا الإعلان كإحالة وليس عطاءً. يتم قفل نوع العطاء والحالة.")}>
            <Award size={13} /> {tr("Award notice", "إحالة")}
          </button>
          <button type="button" className={`rv-clean${cleaned ? " " + cleaned : ""}`} disabled={disabled || (!t.tndrNameEn && !t.tndrNameAr)} onClick={cleanTitles} title={tr("Fix spacing and capital letters in the titles", "تصحيح المسافات والأحرف الكبيرة في العناوين")}>
          <Wand2 size={13} /> {cleaned === "done" ? tr("Titles cleaned", "تم تنظيف العناوين") : cleaned === "same" ? tr("Already clean", "نظيفة بالفعل") : tr("Clean titles", "تنظيف العناوين")}
          </button>
        </div>
        <Tip className={`rv-entity${!t.entityName?.trim() ? " rv-entity--empty" : ""}`} tip={tr("Publishing entity (who issued the tender)", "الجهة الناشرة (من أصدر العطاء)")}>
          <SearchSelect
            dataField="entityName"
            value={t.entityId}
            label={t.entityName}
            initialQuery={t.entityId || t.entityName === "N/A" ? "" : t.entityName}
            placeholder={tr("Please choose the publishing entity.", "يرجى اختيار الجهة الناشرة.")}
            language={language}
            disabled={disabled}
            search={p.searchEntities}
            onPick={(it) => {
              const r = it.data as EntityRow;
              p.onPatch({ entityId: r.id, entityName: r.name_ar || r.name_en, entityLiveId: r.live_id || 0 });
            }}
            onNew={(q) => p.onPatch({ entityId: 0, entityName: q, entityLiveId: 0 })}
          />
        </Tip>
        <div className="rv-row4">
          <Tip tip={tr("Tender number", "رقم العطاء")}><input className="rv-input" dir="auto" disabled={disabled} data-field="tenderNumber" placeholder={tr("Tender number", "رقم العطاء")} value={t.tenderNumber} onChange={set("tenderNumber")} /></Tip>
          <Tip className="rv-src" tip={tr("Source (where the tender was found)", "المصدر (أين وُجد العطاء)")}>{p.sourceNode}</Tip>
          <Tip tip={tr("Notice type", "نوع العطاء")}><Select className="rv-select" disabled={lockedByAward} data-field="adTypeId" value={t.adTypeId ? String(t.adTypeId) : "0"} onChange={set("adTypeId")}>
            <option value="0">{tr("Notice type", "نوع العطاء")}</option>
            {p.adTypes.map((n) => <option key={n.id} value={String(n.id)}>{language === "ar" ? n.name_ar : n.name_en}</option>)}
          </Select></Tip>
          <Tip tip={tr("Tender status", "حالة العطاء")}><Select className="rv-select" disabled={lockedByAward} value={t.tenderStatus} onChange={set("tenderStatus")}>
            {TENDER_STATUSES.map((s) => <option key={s.value} value={s.value}>{language === "ar" ? s.ar : s.en}</option>)}
          </Select></Tip>
        </div>
        <Tip tip={tr("Description", "الوصف")}><textarea
          className="rv-input rv-desc"
          rows={3}
          dir="auto"
          disabled={disabled}
          data-field="description"
          placeholder={tr("Description", "الوصف")}
          value={(descField === "descriptionAr" ? t.descriptionAr : t.descriptionEn) ?? ""}
          onChange={set(descField)}
        /></Tip>
      </div>

      <Tip tip={tr("Categories (what the tender is about)", "الفئات (موضوع العطاء)")}><div data-field="categoryIds" tabIndex={-1} className="rv-cats">
        {sectors.map((id) => (
          <span key={id} className="rv-sector"><Layers size={13} /> {getCategoryLabel(id, language)}</span>
        ))}
        {editable ? (
          <CategoryMultiSelect ids={t.categoryIds} onChange={p.onCategories} language={language} />
        ) : (
          t.categoryIds.map((id) => <span key={id} className="rv-class">{getCategoryLabel(id, language)}</span>)
        )}
      </div></Tip>

      <div className="rv-dates">
        <label className="rv-tip" data-tip={tr("Publish date", "تاريخ النشر")}>
          <span>{tr("Published", "النشر")}</span>
          <DatePicker className="rv-date" language={language} disabled={disabled} dataField="publishDate" value={t.publishDate} onChange={(d) => p.onEdit("publishDate", d)} />
        </label>
        <label className="rv-tip" data-tip={tr("Closing date (deadline)", "تاريخ الإغلاق (الموعد النهائي)")}>
          <span>{tr("Closing", "الإغلاق")}</span>
          <DatePicker className="rv-date" language={language} disabled={disabled} dataField="deadline" value={t.deadline} onChange={(d) => p.onEdit("deadline", d)} />
        </label>
        <label className="rv-tip" data-tip={tr("Tender price (leave empty to publish as 999999999)", "سعر العطاء (اتركه فارغاً ليُنشر 999999999)")}>
          <span>{tr("Price", "السعر")}</span>
          <input className="rv-input" dir="auto" disabled={disabled} data-field="tenderPrice" placeholder="999999999" value={t.tenderPrice} onChange={set("tenderPrice")} />
        </label>
      </div>

      <div className="rv-files rv-tip" data-tip={tr("Attachments (files and images of the tender)", "المرفقات (ملفات وصور العطاء)")}>
        <div className="rv-files-head">
          <Paperclip size={14} /> <strong>{tr("Attachments", "المرفقات")}</strong> <b>{p.items.length}</b>
        </div>
        {editable && (
          <div
            className={`rv-drop${drag ? " over" : ""}`}
            onClick={() => fileInput.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) upload(e.dataTransfer.files); }}
          >
            {busy ? <Loader size={22} className="spin" /> : <UploadCloud size={22} />}
            <strong>{tr("Drag files or click", "اسحب ملفات أو انقر")}</strong>
            <small>PDF · Image</small>
            <input ref={fileInput} type="file" hidden multiple accept="image/png,image/jpeg,image/webp,image/gif,application/pdf" onChange={(e) => { if (e.target.files?.length) upload(e.target.files); e.target.value = ""; }} />
          </div>
        )}
        {err && <p className="attach-error">{err}</p>}
        <ul className="rv-att">
          {p.items.map((it, i) => (
            <li key={it.url}>
              {it.kind === "image" ? <ImageIcon size={14} /> : <FileText size={14} />}
              <span title={it.label}>{tr("Attachment", "مرفق")} {i + 1}</span>
              <button type="button" onClick={() => p.onPreview(it.url)} title={tr("Preview", "معاينة")}><Eye size={14} /></button>
              {editable && (t.attachmentUrls ?? []).includes(it.url) && (
                <button type="button" className="rv-att-rm" onClick={() => p.onEdit("attachmentUrls", (t.attachmentUrls ?? []).filter((u) => u !== it.url))} title={tr("Remove", "إزالة")}><X size={14} /></button>
              )}
            </li>
          ))}
        </ul>
        {safeUrl && (
          <a className="rv-site" href={safeUrl} target="_blank" rel="noopener noreferrer" title={tr("Open the original tender page in a new tab", "فتح صفحة العطاء الأصلية في تبويب جديد")}>
            <Globe2 size={22} />
            <span>{tr("Open the tender link", "فتح رابط العطاء")}</span>
          </a>
        )}
      </div>

      <div className="rv-rail">
        {approved ? (
          editing ? (
            <>
              <button type="button" className="rv-publish" disabled={!ready || p.publishing} onClick={async () => { if (await p.onPublish()) setEditing(false); }} title={ready ? tr("Send for approval again", "إرسال للموافقة مجدداً") : tr("Fill every field first", "أكمل كل الحقول أولاً")}>
                {p.publishing ? <Loader size={16} className="spin" /> : <Send size={16} />}
              </button>
              <button type="button" className="rv-trash" onClick={() => { setEditing(false); p.onCancel(); }} title={tr("Cancel changes", "إلغاء التعديلات")}><X size={15} /></button>
            </>
          ) : (
            canWrite && <button type="button" className="rv-publish rv-edit" onClick={() => setEditing(true)} title={tr("Edit, needs approval again", "تعديل، يحتاج موافقة مجدداً")}><Pencil size={16} /></button>
          )
        ) : (
          <>
            <span className={`rv-light${ready ? " on" : ""}`} title={ready ? tr("Ready to publish", "جاهز للنشر") : tr("Fill every field to publish", "أكمل كل الحقول للنشر")}>
              {ready && <CheckCircle2 size={14} />}
            </span>
            <button type="button" className="rv-publish" disabled={!ready || !canWrite || p.publishing} onClick={p.onPublish} title={ready ? tr("Publish tender", "نشر العطاء") : tr("Fill every field to publish", "أكمل كل الحقول للنشر")}>
              {p.publishing ? <Loader size={16} className="spin" /> : <Send size={16} />}
            </button>
          </>
        )}
        {t.confidence > 0 && (
          <span className={`rv-conf ${t.confidence >= 80 ? "hi" : t.confidence >= 50 ? "mid" : "lo"}`} title={tr("AI extraction accuracy", "دقة استخراج الذكاء الاصطناعي")}>
            <b>{Math.round(t.confidence)}%</b>
            <small>{tr("accuracy", "الدقة")}</small>
          </span>
        )}
      </div>
    </article>
  );
}
