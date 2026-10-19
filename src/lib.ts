/* Types, reference data and pure helpers shared across the UI.
   No React, no component state — safe to import anywhere. */

/** Two-letter avatar text: first letters of the first two words of the name (or its first two characters). */
export const initials = (name: string) => {
  const base = (name || "").split("@")[0].trim();
  const words = base.split(/[\s._-]+/).filter(Boolean);
  const chars = (w: string) => Array.from(w);
  const two = words.length >= 2 ? chars(words[0])[0] + chars(words[1])[0] : chars(words[0] || "?").slice(0, 2).join("");
  return two.toUpperCase();
};

export type Country = { code: string; name: string; arabicName: string; flag: string };
export type Category = { id: number; name: string; arabicName: string; count: number };
export type ReviewState = "Review" | "Approved";
export type TenderStatus = "New" | "Retendering" | "Modified" | "Extended" | "Cancelled";

export type Tender = {
  id: number; // 0 until saved to the database; the DB assigns 1, 2, 3 ...
  tenderNumber: string;
  tndrNameEn: string;
  tndrNameAr: string;
  country: string;
  categoryId: number; // primary category = categoryIds[0] (0 = none)
  categoryIds: number[]; // 1..10 live CMS_Category ids (PDF: CMS_Tender_Category)
  adTypeId: number; // live CMS_Tender_Ad_Type id (0 = not chosen yet)
  entityId: number; // 0 = unassigned (never null)
  entityLiveId?: number; // >0 = matched to a publisher in the live TenderJo list
  entityName: string;
  sourceId: number; // 0 = unassigned (never null)
  sourceLiveId?: number;
  sourceName: string;
  approvedAt?: string;
  exportedAt?: string;
  liveTenderId?: number;
  publishDate: string;
  deadline: string;
  tenderPrice: string;
  tenderStatus: TenderStatus;
  noticeType: string;
  reviewState: ReviewState;
  attachment?: string;
  imageUrl?: string;
  attachmentUrls?: string[]; // spec-doc links when the tender came from a URL
  notes?: string; // free-text internal note — single shared field until per-employee accounts exist
  sourceUrl?: string; // the portal page it was extracted from
  openingDate?: string;
  confidence: number;
  bidBond?: string;
  qualifications?: string;
  submissionLocation?: string;
  descriptionEn?: string;
  descriptionAr?: string;
  uploadedAt?: string;
};

export type QueueItem = {
  url: string;
  status: "pending" | "running" | "done" | "skipped" | "failed";
  found: number;
  note?: string;
  lastSeenAt?: string; // when this exact URL was last checked, any previous run — lets the user pick a starting point
  lastStatus?: string;
  durationMs?: number; // how long this link took to check, this run
  selected?: boolean; // ticked in the list (undefined = ticked) — only ticked links are run / re-run
};

export type SourceRow = { id: number; name_en: string; name_ar: string; region: string; live_id?: number };
export type EntityRow = { id: number; name_en: string; name_ar: string; region: string; live_id?: number };
export type AdType = { id: number; name_en: string; name_ar: string };

/* ── Tender status (data attribute) — separate from the review workflow ──── */
export const TENDER_STATUSES: { value: TenderStatus; en: string; ar: string }[] = [
  { value: "New", en: "New", ar: "جديد" },
  { value: "Retendering", en: "Retendering", ar: "إعادة طرح" },
  { value: "Modified", en: "Modified", ar: "معدّل" },
  { value: "Extended", en: "Extended", ar: "تمديد" },
  { value: "Cancelled", en: "Cancelled", ar: "ملغي" },
];

/* ── Ad / notice type (نوع العطاء) ─────────────────────────────────────────────
   The live CMS_Tender_Ad_Type list, fetched from /api/ad-types at startup. The
   tender stores the id; `noticeType` keeps the Arabic name for display/CSV. */
export let AD_TYPES: AdType[] = [];
export const setAdTypes = (list: AdType[]) => {
  AD_TYPES = list;
};

export const fieldTranslations: Record<string, string> = {
  tender_id: "المعرف التسلسلي",
  tender_number: "رقم العطاء",
  tndr_name_en: "اسم العطاء (إنجليزي)",
  tndr_name_ar: "اسم العطاء (عربي)",
  issuing_entity: "الجهة المصدرة",
  tender_status: "حالة العطاء",
  notice_type: "نوع العطاء",
  publish_date: "تاريخ النشر",
  deadline: "الموعد النهائي",
  tender_price: "سعر العطاء",
  category_id: "الفئة",
  source: "المصدر",
  source_url: "رابط المصدر",
  country: "الدولة",
  review_state: "حالة المراجعة",
  bid_bond: "كفالة العطاء",
  qualifications: "المؤهلات المطلوبة",
  submission_location: "مكان التقديم",
  description_en: "الوصف (إنجليزي)",
  description_ar: "الوصف (عربي)",
  notes: "ملاحظات",
  uploaded_at: "تاريخ الرفع",
  confidence: "نسبة ثقة الذكاء الاصطناعي",
};

export const columnLabel = (label: string) =>
  fieldTranslations[label] ? `${label} / ${fieldTranslations[label]}` : label;

export const text = (language: "en" | "ar", english: string, arabic: string) =>
  language === "ar" ? arabic : english;

export const reviewStateText = (language: "en" | "ar", state: ReviewState) =>
  state === "Approved"
    ? text(language, "Approved", "معتمد")
    : text(language, "Under Review", "قيد المراجعة");

export const tenderStatusText = (language: "en" | "ar", value: string) => {
  const found = TENDER_STATUSES.find((s) => s.value === value);
  return found ? text(language, found.en, found.ar) : value || "—";
};

export const noticeTypeText = (language: "en" | "ar", ar: string, adTypeId = 0) => {
  const found = AD_TYPES.find((n) => (adTypeId ? n.id === adTypeId : n.name_ar === ar));
  if (!found) return ar || "—";
  return language === "ar" ? found.name_ar : found.name_en;
};

export const countries: Country[] = [
  { code: "WW", name: "Global", arabicName: "عالمي", flag: "🌐" },
  { code: "JO", name: "Jordan", arabicName: "الأردن", flag: "🇯🇴" },
  { code: "AE", name: "United Arab Emirates", arabicName: "الإمارات", flag: "🇦🇪" },
  { code: "BH", name: "Bahrain", arabicName: "البحرين", flag: "🇧🇭" },
  { code: "SA", name: "Saudi Arabia", arabicName: "السعودية", flag: "🇸🇦" },
  { code: "IQ", name: "Iraq", arabicName: "العراق", flag: "🇮🇶" },
  { code: "OM", name: "Oman", arabicName: "سلطنة عمان", flag: "🇴🇲" },
  { code: "SY", name: "Syria", arabicName: "سوريا", flag: "🇸🇾" },
  { code: "PS", name: "Palestine", arabicName: "فلسطين", flag: "🇵🇸" },
  { code: "QA", name: "Qatar", arabicName: "قطر", flag: "🇶🇦" },
  { code: "LB", name: "Lebanon", arabicName: "لبنان", flag: "🇱🇧" },
  { code: "LY", name: "Libya", arabicName: "ليبيا", flag: "🇱🇾" },
];

export const categories: Category[] = (
  [
    [35, "Consultancy Services", "الدراسات والاستشارات", 18568],
    [6, "Buildings", "انشاءات الابنية", 128136],
    [36, "Roads & Bridges", "الطرق والجسور والانفاق", 31575],
    [37, "Water & Sewage", "المياه والصرف الصحي", 17029],
    [38, "Electromechanical", "مقاولات الكهرباء والميكانيك", 68722],
    [39, "Specialized Works", "اشغال متخصصة", 32556],
    [12, "Industrial and Supplies", "الصناعات والتوريدات", 152452],
    [15, "Mgmt. & Financial Services", "الخدمات الادارية والمالية", 21125],
    [5, "Information and Communications Technology", "تكنولوجيا المعلومات والاتصالات", 78687],
    [1, "Audio & Visual", "السمعية والبصرية", 13907],
    [23, "Real Estate", "العقارات والايجارات", 88047],
    [7, "Environment & Agriculture", "البيئة والزراعة", 17203],
    [16, "Marketing", "التسويق", 18511],
    [11, "Health & Laboratory", "الصحة والادوات المخبرية", 139815],
    [19, "Monitoring & Security", "المراقبة والحماية", 18614],
    [17, "Office Supplies & Printing", "اللوازم المكتبية والطباعة", 33507],
    [20, "Training & Learning", "التدريب والتعليم", 10414],
    [10, "Furniture & Decoration", "اعمال الاثاث والديكور", 22091],
    [40, "Transport/Logistics", "النقل/ الخدمات اللوجستية", 11011],
    [14, "Insurance", "التامين", 3733],
    [9, "Foods", "الغذاء", 13877],
    [43, "Electrical Devices & Housewares", "الاجهزة الكهربائية والادوات المنزلية", 8952],
    [3, "Clothes & Textile", "الملابس والنسيج", 15346],
    [2, "Cleaning", "الخدمات الفندقية والتنظيف", 19252],
    [21, "Automotive", "الاليات والمركبات", 78448],
    [30, "Auctions & Scrap", "المزادات العلنية والسكراب", 35930],
    [22, "Miscellaneous", "متفرقات", 12576],
    [41, "Judicial Enforcement", "مزادات القضايا التنفيذية", 71590],
  ] as [number, string, string, number][]
).map(([id, name, arabicName, count]) => ({ id, name, arabicName, count }));

export const todayISO = () => new Date().toISOString().split("T")[0];

// Tender date text (ISO, y/m/d, day-first d/m/y, Arabic digits) -> "YYYY-MM-DD", or "" if unreadable.
// Plain string compare on the result is then a correct date compare.
export const toISODate = (s?: string) => {
  const n = (s || "").trim().replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
  const p = (x: string) => x.padStart(2, "0");
  let m = n.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${p(m[2])}-${p(m[3])}`;
  m = n.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  return m ? `${m[3]}-${p(m[2])}-${p(m[1])}` : "";
};

// Every distinct http(s) link in pasted text (newline/space/comma separated).
export const extractLinks = (s: string) =>
  Array.from(new Set(s.match(/https?:\/\/[^\s,;"'<>]+/gi) || []));

export const emptyTender: Tender = {
  id: 0,
  tenderNumber: "",
  tndrNameEn: "",
  tndrNameAr: "",
  country: "JO",
  categoryId: 0,
  categoryIds: [],
  adTypeId: 0,
  entityId: 0,
  entityName: "",
  sourceId: 0,
  sourceName: "",
  publishDate: "",
  deadline: "",
  tenderPrice: "",
  tenderStatus: "New",
  noticeType: "",
  reviewState: "Review",
  confidence: 0,
  bidBond: "",
  qualifications: "",
  submissionLocation: "",
  descriptionEn: "",
  descriptionAr: "",
};

// categoryIds is the source of truth (1..10, unique); categoryId mirrors its first entry.
const completeCategories = (t: Partial<Tender>) => {
  const raw = Array.isArray(t.categoryIds) ? t.categoryIds : t.categoryId ? [t.categoryId] : [];
  const categoryIds = [...new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 10);
  return { categoryIds, categoryId: categoryIds[0] || 0 };
};

export const completeTender = (tender: Partial<Tender>): Tender => ({
  ...emptyTender,
  ...tender,
  id: Number(tender.id) || 0,
  reviewState: tender.reviewState === "Approved" ? "Approved" : "Review",
  tenderStatus:
    TENDER_STATUSES.find((s) => s.value === tender.tenderStatus)?.value ?? "New",
  noticeType: tender.noticeType || "",
  adTypeId: Number(tender.adTypeId) || 0,
  confidence: typeof tender.confidence === "number" ? tender.confidence : 0,
  country: tender.country || "JO",
  ...completeCategories(tender),
  entityId: Number(tender.entityId) || 0,
  entityName: tender.entityName || "",
  sourceId: Number(tender.sourceId) || 0,
  sourceName: tender.sourceName || "",
  // Keep the real extracted/stored date; "" renders as "—" rather than a fake today.
  publishDate: (tender.publishDate || "").trim(),
  uploadedAt: tender.uploadedAt || new Date().toISOString(),
});

// True only for something we can put in an <img>. A /data/ path can now hold a
// PDF/docx too, so the extension has to match — not just the prefix.
export const isImageSrc = (u?: string) =>
  !!u && (u.startsWith("data:image") || /\.(png|jpe?g|webp|gif)(\?|#|$)/i.test(u));

// Fields that must be non-empty before a tender is published to the classifier.
export const REQUIRED_FIELDS: { key: keyof Tender; en: string; ar: string }[] = [
  { key: "tenderNumber", en: "Tender number", ar: "رقم العطاء" },
  { key: "tndrNameEn", en: "Tender name (English)", ar: "اسم العطاء (إنجليزي)" },
  { key: "tndrNameAr", en: "Tender name (Arabic)", ar: "اسم العطاء (عربي)" },
  { key: "entityName", en: "Issuing entity", ar: "الجهة المصدرة" },
  { key: "publishDate", en: "Publish date", ar: "تاريخ النشر" },
  { key: "deadline", en: "Deadline", ar: "الموعد النهائي" },
  { key: "tenderPrice", en: "Tender price", ar: "سعر العطاء" },
  { key: "descriptionEn", en: "Description (English)", ar: "الوصف (إنجليزي)" },
  { key: "descriptionAr", en: "Description (Arabic)", ar: "الوصف (عربي)" },
  // ID-backed fields the TenderJo handoff needs (server enforces the same on approve).
  { key: "adTypeId", en: "Notice type", ar: "نوع العطاء" },
  { key: "categoryIds", en: "Category (at least 1)", ar: "الفئة (واحدة على الأقل)" },
  { key: "sourceId", en: "Source", ar: "المصدر" },
];

// Fields the server refuses to approve without (ids + real dates) — "Mark N/A" and
// "Publish anyway" don't apply to these.
export const HARD_FIELDS = new Set<string>(["adTypeId", "categoryIds", "sourceId", "publishDate", "deadline"]);

// A date the server can turn into YYYY-MM-DD (ISO, y/m/d or day-first d/m/y, Arabic digits ok).
const looksLikeDate = (s: string) => {
  const n = s.trim().replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
  return /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(n) || /^\d{1,2}[-/.]\d{1,2}[-/.]\d{4}/.test(n);
};

// Empty = blank text, a 0/negative id, an empty list, or (hard date fields) unparseable.
export const fieldIsEmpty = (t: Tender, key: keyof Tender) => {
  const v = t[key];
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "number") return !(v > 0);
  const s = String(v ?? "").trim();
  if (key === "publishDate" || key === "deadline") return !looksLikeDate(s);
  return !s;
};

// What the review form can actually fill: it has ONE description box, so either language satisfies it.
export const reviewMissing = (t: Tender) => {
  const m = REQUIRED_FIELDS.filter((f) => f.key !== "descriptionEn" && f.key !== "descriptionAr" && fieldIsEmpty(t, f.key));
  if (fieldIsEmpty(t, "descriptionEn") && fieldIsEmpty(t, "descriptionAr")) m.push({ key: "descriptionAr", en: "Description", ar: "الوصف" });
  return m;
};

export const formatUploadDate = (value?: string) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(date);
};

// Coarse "how long ago" for a link's last-checked timestamp in the bookmark
// queue — precise-enough for "should I start from here", not a clock.
export const timeAgo = (iso: string, language: "en" | "ar") => {
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return text(language, "just now", "الآن");
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return text(language, "just now", "الآن");
  if (mins < 60) return text(language, `${mins}m ago`, `قبل ${mins} د`);
  const hours = Math.floor(mins / 60);
  if (hours < 24) return text(language, `${hours}h ago`, `قبل ${hours} س`);
  const days = Math.floor(hours / 24);
  return text(language, `${days}d ago`, `قبل ${days} يوم`);
};
