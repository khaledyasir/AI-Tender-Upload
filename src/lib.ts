import categoryRows from "../shared/category-tree.json" with { type: "json" };

/* Types, reference data and pure helpers shared across the UI.
   No React, no component state, safe to import anywhere. */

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
  notes?: string; // free-text internal note, single shared field until per-employee accounts exist
  sourceUrl?: string; // the portal page it was extracted from
  runLog?: string; // log file of the run that pulled it (server/logs), for flagged cases
  runDates?: string; // the dates that run was limited to, "2026-10-01 → 2026-11-04"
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
  lastSeenAt?: string; // when this exact URL was last checked, any previous run, lets the user pick a starting point
  lastStatus?: string;
  durationMs?: number; // how long this link took to check, this run
  selected?: boolean; // ticked in the list (undefined = ticked), only ticked links are run / re-run
};

export type SourceRow = { id: number; name_en: string; name_ar: string; region: string; live_id?: number };
export type EntityRow = { id: number; name_en: string; name_ar: string; region: string; live_id?: number };
export type AdType = { id: number; name_en: string; name_ar: string };

/* ── Tender status (data attribute), separate from the review workflow ──── */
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
  return found ? text(language, found.en, found.ar) : value || "-";
};

export const noticeTypeText = (language: "en" | "ar", ar: string, adTypeId = 0) => {
  const found = AD_TYPES.find((n) => (adTypeId ? n.id === adTypeId : n.name_ar === ar));
  if (!found) return ar || "-";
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
// The "Miscellaneous" sector (id 22) and everything under it is not a real answer: it is never kept,
// so a tender that only got a miscellaneous category shows "category" as a missing field.
const MISC_IDS = new Set<number>((categoryRows as { id: number; parentId: number }[]).filter((r) => r.id === 22 || r.parentId === 22).map((r) => r.id));
export const isMiscCategory = (id: number) => MISC_IDS.has(id);

const completeCategories = (t: Partial<Tender>) => {
  const raw = Array.isArray(t.categoryIds) ? t.categoryIds : t.categoryId ? [t.categoryId] : [];
  const categoryIds = [...new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n > 0 && !MISC_IDS.has(n)))].slice(0, 10);
  return { categoryIds, categoryId: categoryIds[0] || 0 };
};

// The site opens in Arabic; the choice of English is remembered on this device.
export const getLang = (): "en" | "ar" => {
  try { return localStorage.getItem("tj.lang") === "en" ? "en" : "ar"; } catch { return "ar"; }
};
export const saveLang = (l: "en" | "ar") => { try { localStorage.setItem("tj.lang", l); } catch { /* storage blocked */ } };

// A tender with no deadline gets one a week after its publish date ("" if the publish date is unreadable).
export const weekAfter = (publishDate?: string) => {
  const iso = toISODate(publishDate);
  if (!iso) return "";
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7);
  return d.toISOString().slice(0, 10);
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
  // Keep the real extracted/stored date; "" renders as "-" rather than a fake today.
  publishDate: (tender.publishDate || "").trim(),
  deadline: (tender.deadline || "").trim() || weekAfter(tender.publishDate),
  uploadedAt: tender.uploadedAt || new Date().toISOString(),
});

// True only for something we can put in an <img>. A /data/ path can now hold a
// PDF/docx too, so the extension has to match, not just the prefix.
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

// Fields the server refuses to approve without (ids + real dates), "Mark N/A" and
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
// The price is optional: publishing without one stores 999999999.
export const reviewMissing = (t: Tender) => {
  const m = REQUIRED_FIELDS.filter((f) => f.key !== "descriptionEn" && f.key !== "descriptionAr" && f.key !== "tenderPrice" && fieldIsEmpty(t, f.key));
  if (fieldIsEmpty(t, "descriptionEn") && fieldIsEmpty(t, "descriptionAr")) m.push({ key: "descriptionAr", en: "Description", ar: "الوصف" });
  return m;
};

export const formatUploadDate = (value?: string) => {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(date);
};

// Coarse "how long ago" for a link's last-checked timestamp in the bookmark
// queue, precise-enough for "should I start from here", not a clock.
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

/* ── Plain-language problems ────────────────────────────────────────────────
   Anything shown to a person after something fails goes through these two, so nobody
   ever reads "HTTP 500" or "Failed to fetch". */
export const problemText = (status: number, serverMsg: string | undefined, language: "en" | "ar") => {
  const t = (en: string, ar: string) => text(language, en, ar);
  const retry = status >= 500 ? t(" Please try again in a moment. If it keeps happening, tell your administrator.", " حاول مرة أخرى بعد قليل. إذا تكرر الأمر فأخبر المسؤول.") : "";
  const msg = (serverMsg || "").trim().replace(/\.+$/, "");
  if (msg) return `${msg}.${retry}`;
  if (status === 400 || status === 422) return t("Something was wrong with that request. Refresh the page and try again.", "حدثت مشكلة في الطلب. حدّث الصفحة وحاول مرة أخرى.");
  if (status === 401) return t("Your session has ended. Please sign in again.", "انتهت جلستك. سجّل الدخول من جديد.");
  if (status === 403) return t("You do not have permission to do this. Ask an administrator if you need access.", "ليست لديك صلاحية لهذا الإجراء. اطلب الصلاحية من المسؤول إن لزم.");
  if (status === 404) return t("We could not find what you asked for. It may have been removed. Refresh the page and try again.", "تعذر العثور على المطلوب. ربما تمت إزالته. حدّث الصفحة وحاول مرة أخرى.");
  if (status === 408 || status === 504) return t("This took too long. Please try again.", "استغرق الأمر وقتاً طويلاً. حاول مرة أخرى.");
  if (status === 502 || status === 503) return t("The server could not answer in time. This is usually temporary, so please try again in a moment.", "لم يتمكن الخادم من الرد في الوقت المناسب. هذا مؤقت عادةً، حاول مرة أخرى بعد قليل."); // before the generic 5xx text
  if (status === 413) return t("That file is too big. Try a smaller one.", "الملف كبير جداً. جرّب ملفاً أصغر.");
  if (status === 429) return t("Too many requests at once. Wait a minute and try again.", "طلبات كثيرة دفعة واحدة. انتظر دقيقة ثم حاول مرة أخرى.");
  if (status >= 500) return t("Something went wrong on our side." + retry, "حدث خطأ من جانبنا." + retry);
  return t("Something went wrong. Please try again.", "حدث خطأ ما. حاول مرة أخرى.");
};

/** Turn whatever was thrown into a sentence a non-technical person can act on. */
export const friendlyError = (err: unknown, language: "en" | "ar", fallbackEn = "Something went wrong. Please try again.", fallbackAr = "حدث خطأ ما. حاول مرة أخرى.") => {
  const msg = err instanceof Error ? err.message.trim() : "";
  if (err instanceof TypeError || /failed to fetch|networkerror|load failed|network request failed|network error/i.test(msg))
    return text(language, "Could not reach the server. Check your internet connection and try again.", "تعذر الاتصال بالخادم. تحقق من اتصالك بالإنترنت وحاول مرة أخرى.");
  const http = msg.match(/^HTTP (\d{3})/);
  if (http) return problemText(Number(http[1]), undefined, language);
  if (!msg || /^(unknown( api)? error|error|undefined)$/i.test(msg)) return text(language, fallbackEn, fallbackAr);
  return msg;
};

/* ── Title clean-up ─────────────────────────────────────────────────────────
   English: Title Case that keeps short joining words lowercase ("of", "the", "for") and keeps
   acronyms as they are. A title typed in ALL CAPS is lowered first (known acronyms like UAE stay up).
   Arabic: only stray spaces are tidied (Arabic has no capital letters). */
const SMALL_WORDS = new Set("a an the and or nor but for so yet of in on at by to up as per via with from into onto over than vs".split(" "));
const KEEP_UPPER = new Set("UAE KSA USA UK EU UN GCC RFQ RFP RFI EOI IT ICT HVAC LED PVC UPS CCTV GPS GIS ERP SAP HR PC TV AC ID IP LAN WAN VOIP SCADA EPC BOQ MEP HSE QA QC PPE IPC CT MRI ECG KG KW MW KV SMS API PDF IV II III IV VI VII VIII IX LLC PLC".split(" "));

const capWord = (w: string) => w.replace(/[A-Za-zÀ-ɏ]/, (c) => c.toUpperCase());

export const cleanTitle = (input: string) => {
  let t = (input || "").replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").trim();
  t = t.replace(/\s+([,;:.!?)])/g, "$1").replace(/([(])\s+/g, "$1").replace(/([,;:])(?=[^\s\d])/g, "$1 ");
  if (!/[A-Za-z]/.test(t)) return t; // Arabic / numbers only: spacing was the only fix
  const allCaps = !/[a-z]/.test(t);
  let startOfPhrase = true;
  const out = t.split(" ").map((token, i, all) => {
    const fixed = token.split(/(-|\/)/).map((part, pi) => {
      if (!/[A-Za-z]/.test(part)) return part;
      const core = part.replace(/[^A-Za-z]/g, "");
      if (KEEP_UPPER.has(core.toUpperCase()) && (allCaps || core === core.toUpperCase())) return part.toUpperCase();
      const lowerOnly = part === part.toLowerCase();
      if (!allCaps && !lowerOnly) return part; // already has its own capitals: acronym, brand, camelCase
      const word = part.toLowerCase();
      const first = startOfPhrase && pi === 0;
      const last = i === all.length - 1;
      if (!first && !last && SMALL_WORDS.has(core.toLowerCase())) return word;
      return capWord(word);
    }).join("");
    startOfPhrase = /[:.–-]$/.test(token) || token === "-";
    return fixed;
  });
  return out.join(" ");
};

/* ── Tidy links ──────────────────────────────────────────────────────────────
   A spreadsheet row such as  https://www.facebook.com/Page/,Facebook,https://rss.app/feeds/x.xml,True,OK
   can end up in the list as ONE broken "link". A comma that starts the next cell ends the link; rss.app feed
   addresses are not pages and are dropped; Facebook / Instagram addresses lose their trailing slash.
   A link that needs no repair is returned exactly as it was, so nothing already checked loses its history. */
const CELL_COMMA = /,(?=https?:\/\/|[^,\/?#=&\s]{1,30},)/;
const SOCIAL_HOST = /(^|\.)(facebook\.com|instagram\.com)$/i;
const FEED_HOST = /(^|\.)rss\.app$/i;

/** The tidy form of one link, or null when it should not be in the list at all. */
export const tidyLink = (raw: string): string | null => {
  let out = String(raw || "").trim().split(CELL_COMMA)[0].replace(/[.,;:!?)\]}>*]+$/, "");
  let host: string;
  try { host = new URL(out).hostname; } catch { return null; }
  if (FEED_HOST.test(host)) return null;
  if (SOCIAL_HOST.test(host)) out = out.replace(/\/+(?=[?#]|$)/, "");
  return out;
};

/** Tidy every link, drop the ones that are not pages, and remove repeats (first one wins). */
export const cleanLinks = (list: string[]) => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const u = tidyLink(raw);
    if (u && !seen.has(u)) { seen.add(u); out.push(u); }
  }
  return out;
};

/** Facebook / Instagram links share one signed-in account, so they are checked one at a time. */
export const isSocialLink = (url: string) => {
  try { return SOCIAL_HOST.test(new URL(url).hostname); } catch { return false; }
};
