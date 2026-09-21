/* Types, reference data and pure helpers shared across the UI.
   No React, no component state — safe to import anywhere. */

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
  categoryId: number;
  entityId: number; // 0 = unassigned (never null)
  entityName: string;
  sourceId: number; // 0 = unassigned (never null)
  sourceName: string;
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
};

export type SourceRow = { id: number; name_en: string; name_ar: string; region: string };
export type EntityRow = { id: number; name_en: string; name_ar: string; region: string };

/* ── Tender status (data attribute) — separate from the review workflow ──── */
export const TENDER_STATUSES: { value: TenderStatus; en: string; ar: string }[] = [
  { value: "New", en: "New", ar: "جديد" },
  { value: "Retendering", en: "Retendering", ar: "إعادة طرح" },
  { value: "Modified", en: "Modified", ar: "معدّل" },
  { value: "Extended", en: "Extended", ar: "تمديد" },
  { value: "Cancelled", en: "Cancelled", ar: "ملغي" },
];

/* ── Notice type (نوع العطاء) ──────────────────────────────────────────────── */
export const NOTICE_TYPES: { ar: string; en: string }[] = [
  { ar: "عطاء", en: "Tender" },
  { ar: "مناقصة", en: "Competitive Bid" },
  { ar: "استدراج عروض اسعار", en: "Request for Quotations" },
  { ar: "تأهيل مسبق", en: "Prequalification" },
  { ar: "التعبير عن الاهتمام", en: "Expression of Interest" },
  { ar: "اشعار معلومات مسبق", en: "Prior Information Notice" },
  { ar: "فرصة استثمارية", en: "Investment Opportunity" },
  { ar: "مزاد علني", en: "Public Auction" },
  { ar: "طلب تقديم مقترح", en: "Request for Proposal" },
  { ar: "اشعار نية الارساء", en: "Notice of Intention to Award" },
  { ar: "اشعار بالارساء", en: "Award Notice" },
  { ar: "اشعار الالغاء", en: "Cancellation Notice" },
  { ar: "اشعار اختبار السوق", en: "Market Testing Notice" },
  { ar: "شراء خدمات", en: "Procurement of Services" },
  { ar: "توقعات المشتريات", en: "Procurement Forecast" },
  { ar: "اشعار التوريد", en: "Supply Notice" },
  { ar: "طلب عرض سعر", en: "Request for Price Offer" },
  { ar: "طلب ابداء اهتمام", en: "Request to Express Interest" },
  { ar: "طلب تقديم تطبيقات", en: "Request for Applications" },
];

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

export const noticeTypeText = (language: "en" | "ar", ar: string) => {
  const found = NOTICE_TYPES.find((n) => n.ar === ar);
  if (!found) return ar || "—";
  return language === "ar" ? found.ar : found.en;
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

export const emptyTender: Tender = {
  id: 0,
  tenderNumber: "",
  tndrNameEn: "",
  tndrNameAr: "",
  country: "JO",
  categoryId: 22,
  entityId: 0,
  entityName: "",
  sourceId: 0,
  sourceName: "",
  publishDate: "",
  deadline: "",
  tenderPrice: "",
  tenderStatus: "New",
  noticeType: "عطاء",
  reviewState: "Review",
  confidence: 0,
  bidBond: "",
  qualifications: "",
  submissionLocation: "",
  descriptionEn: "",
  descriptionAr: "",
};

export const completeTender = (tender: Partial<Tender>): Tender => ({
  ...emptyTender,
  ...tender,
  id: Number(tender.id) || 0,
  reviewState: tender.reviewState === "Approved" ? "Approved" : "Review",
  tenderStatus:
    TENDER_STATUSES.find((s) => s.value === tender.tenderStatus)?.value ?? "New",
  noticeType: tender.noticeType || "عطاء",
  confidence: typeof tender.confidence === "number" ? tender.confidence : 0,
  country: tender.country || "JO",
  categoryId: tender.categoryId || 22,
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
  { key: "deadline", en: "Deadline", ar: "الموعد النهائي" },
  { key: "tenderPrice", en: "Tender price", ar: "سعر العطاء" },
  { key: "descriptionEn", en: "Description (English)", ar: "الوصف (إنجليزي)" },
  { key: "descriptionAr", en: "Description (Arabic)", ar: "الوصف (عربي)" },
];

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
