import { ChangeEvent, DragEvent, useMemo, useRef, useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  Database,
  Download,
  Edit3,
  FileImage,
  FilePlus2,
  Filter,
  FolderTree,
  Globe2,
  Image as ImageIcon,
  List,
  Maximize2,
  Search,
  Tag,
  UploadCloud,
  X,
  AlertCircle,
  Loader,
  Edit2,
  Save,
  Send,
  CheckCircle2,
  FileStack,
  Sparkles,
} from "lucide-react";
import "./styles.css";
import { CategoryTreeSelect, getCategoryLabel } from "./CategoryTreeSelect";

type Country = { code: string; name: string; arabicName: string; flag: string };
type Category = { id: number; name: string; arabicName: string; count: number };
type ReviewState = "Review" | "Approved";
type TenderStatus =
  | "New"
  | "Retendering"
  | "Modified"
  | "Extended"
  | "Cancelled";

type Tender = {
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
  confidence: number;
  bidBond?: string;
  qualifications?: string;
  submissionLocation?: string;
  descriptionEn?: string;
  descriptionAr?: string;
  uploadedAt?: string;
};

type SourceRow = { id: number; name_en: string; name_ar: string; region: string };
type EntityRow = { id: number; name_en: string; name_ar: string; region: string };

/* ── Tender status (data attribute) — separate from the review workflow ──── */
const TENDER_STATUSES: { value: TenderStatus; en: string; ar: string }[] = [
  { value: "New", en: "New", ar: "جديد" },
  { value: "Retendering", en: "Retendering", ar: "إعادة طرح" },
  { value: "Modified", en: "Modified", ar: "معدّل" },
  { value: "Extended", en: "Extended", ar: "تمديد" },
  { value: "Cancelled", en: "Cancelled", ar: "ملغي" },
];

/* ── Notice type (نوع العطاء) ──────────────────────────────────────────────── */
const NOTICE_TYPES: { ar: string; en: string }[] = [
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

const fieldTranslations: Record<string, string> = {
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
  country: "الدولة",
  review_state: "حالة المراجعة",
  bid_bond: "كفالة العطاء",
  qualifications: "المؤهلات المطلوبة",
  submission_location: "مكان التقديم",
  description_en: "الوصف (إنجليزي)",
  description_ar: "الوصف (عربي)",
  uploaded_at: "تاريخ الرفع",
  confidence: "نسبة ثقة الذكاء الاصطناعي",
};
const columnLabel = (label: string) =>
  fieldTranslations[label] ? `${label} / ${fieldTranslations[label]}` : label;
const text = (language: "en" | "ar", english: string, arabic: string) =>
  language === "ar" ? arabic : english;

const reviewStateText = (language: "en" | "ar", state: ReviewState) =>
  state === "Approved"
    ? text(language, "Approved", "معتمد")
    : text(language, "Under Review", "قيد المراجعة");
const tenderStatusText = (language: "en" | "ar", value: string) => {
  const found = TENDER_STATUSES.find((s) => s.value === value);
  return found ? text(language, found.en, found.ar) : value || "—";
};
const noticeTypeText = (language: "en" | "ar", ar: string) => {
  const found = NOTICE_TYPES.find((n) => n.ar === ar);
  if (!found) return ar || "—";
  return language === "ar" ? found.ar : found.en;
};

const countries: Country[] = [
  { code: "JO", name: "Jordan", arabicName: "الأردن", flag: "🇯🇴" },
  {
    code: "AE",
    name: "United Arab Emirates",
    arabicName: "الإمارات",
    flag: "🇦🇪",
  },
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

const categories: Category[] = [
  [35, "Consultancy Services", "الدراسات والاستشارات", 18568],
  [6, "Buildings", "انشاءات الابنية", 128136],
  [36, "Roads & Bridges", "الطرق والجسور والانفاق", 31575],
  [37, "Water & Sewage", "المياه والصرف الصحي", 17029],
  [38, "Electromechanical", "مقاولات الكهرباء والميكانيك", 68722],
  [39, "Specialized Works", "اشغال متخصصة", 32556],
  [12, "Industrial and Supplies", "الصناعات والتوريدات", 152452],
  [15, "Mgmt. & Financial Services", "الخدمات الادارية والمالية", 21125],
  [
    5,
    "Information and Communications Technology",
    "تكنولوجيا المعلومات والاتصالات",
    78687,
  ],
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
  [
    43,
    "Electrical Devices & Housewares",
    "الاجهزة الكهربائية والادوات المنزلية",
    8952,
  ],
  [3, "Clothes & Textile", "الملابس والنسيج", 15346],
  [2, "Cleaning", "الخدمات الفندقية والتنظيف", 19252],
  [21, "Automotive", "الاليات والمركبات", 78448],
  [30, "Auctions & Scrap", "المزادات العلنية والسكراب", 35930],
  [22, "Miscellaneous", "متفرقات", 12576],
  [41, "Judicial Enforcement", "مزادات القضايا التنفيذية", 71590],
].map(([id, name, arabicName, count]) => ({
  id: id as number,
  name: name as string,
  arabicName: arabicName as string,
  count: count as number,
}));

const todayISO = () => new Date().toISOString().split("T")[0];

const emptyTender: Tender = {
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

const completeTender = (tender: Partial<Tender>): Tender => ({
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
  publishDate: (tender.publishDate || "").trim() || todayISO(),
  uploadedAt: tender.uploadedAt || new Date().toISOString(),
});

const formatUploadDate = (value?: string) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
};

function App() {
  const [countryCode, setCountryCode] = useState("JO");
  const [language, setLanguage] = useState<"en" | "ar">("en");
  const [tenders, setTenders] = useState<Tender[]>([]);
  const [loadingTenders, setLoadingTenders] = useState(true);
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [entities, setEntities] = useState<EntityRow[]>([]);

  const refreshTenders = async () => {
    try {
      const data = await (await fetch("/api/tenders")).json();
      if (Array.isArray(data)) setTenders(data.map(completeTender));
    } catch (err) {
      console.error("Failed to refresh tenders:", err);
    }
  };

  // Fetch tenders on mount
  useEffect(() => {
    setLoadingTenders(true);
    fetch("/api/tenders")
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data)) {
          setTenders(data.map(completeTender));
        } else {
          console.error("API returned an error instead of an array:", data);
        }
        setLoadingTenders(false);
      })
      .catch((err) => {
        console.error("Failed to fetch tenders:", err);
        setLoadingTenders(false);
      });
  }, []);

  // Fetch reference data scoped to the selected region (country code).
  useEffect(() => {
    fetch(`/api/sources?countryCode=${countryCode}`)
      .then((res) => res.json())
      .then((data) => Array.isArray(data) && setSources(data))
      .catch(() => setSources([]));
    fetch(`/api/entities?countryCode=${countryCode}`)
      .then((res) => res.json())
      .then((data) => Array.isArray(data) && setEntities(data))
      .catch(() => setEntities([]));
  }, [countryCode]);

  const [selected, setSelected] = useState<Tender>(emptyTender);
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [sourceId, setSourceId] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [progress, setProgress] = useState(0);
  const [showUpload, setShowUpload] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [fullScreenImage, setFullScreenImage] = useState<string | null>(null);
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [showFilter, setShowFilter] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [tenderTab, setTenderTab] = useState<"review" | "approved">("review");
  const [uploadedImagePreviews, setUploadedImagePreviews] = useState<string[]>([]);
  const [editingTenderId, setEditingTenderId] = useState<number | null>(null);
  const [extractionSummary, setExtractionSummary] = useState<
    { tenders: number; images: number; failed: number; firstId: number } | null
  >(null);
  const [tenderEdits, setTenderEdits] = useState<Record<number, Partial<Tender>>>({});
  const activeCountry =
    countries.find((country) => country.code === countryCode) ?? countries[0];
  const brandName = activeCountry.code === "JO"
    ? "TenderJo"
    : `Tender${activeCountry.code}`;
  const openUploader = () => {
    setUploadError("");
    setProgress(0);
    setFiles([]);
    setUploadedImagePreviews([]);
    setShowUpload(true);
  };
  const filtered = useMemo(
    () =>
      tenders
        .filter(
          (tender) =>
            tender.country === countryCode &&
            (categoryFilter === "All" ||
              String(tender.categoryId) === categoryFilter) &&
            `${tender.tndrNameEn} ${tender.tndrNameAr} ${tender.entityName} ${tender.tenderNumber} ${tender.id}`
              .toLowerCase()
              .includes(query.toLowerCase()),
        )
        .sort((a, b) => a.id - b.id),
    [categoryFilter, countryCode, query, tenders],
  );
  const reviewTenders = useMemo(
    () => filtered.filter((t) => t.reviewState !== "Approved"),
    [filtered],
  );
  const approvedTenders = useMemo(
    () => filtered.filter((t) => t.reviewState === "Approved"),
    [filtered],
  );
  const tabTenders = tenderTab === "approved" ? approvedTenders : reviewTenders;

  const sourceLabel = (id?: number | null) => {
    const s = sources.find((row) => row.id === id);
    return s ? (language === "ar" ? s.name_ar : s.name_en) : "";
  };

  const selectFiles = (nextFiles: File[]) => {
    const imageFiles = nextFiles.filter((file) => file.type.startsWith("image/"));
    setFiles(imageFiles);
    Promise.all(imageFiles.map((file) => new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(file);
    }))).then(setUploadedImagePreviews);
  };
  const handleDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setIsDragging(false);
    selectFiles(Array.from(event.dataTransfer.files));
  };
  const handleInput = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) {
      const selectedFiles = Array.from(event.target.files);
      selectFiles(selectedFiles);
    }
  };
  const processFiles = async () => {
    if (!files.length || !sourceId) return;
    setUploadError("");
    setProgress(18);
    try {
      const formData = new FormData();
      files.forEach((file) => formData.append("images", file));
      formData.append("country", countryCode);
      formData.append("sourceId", sourceId);
      setProgress(42);
      const response = await fetch("/api/extract-tenders", {
        method: "POST",
        body: formData,
      });
      if (!response.ok) {
        const errorPayload = (await response.json().catch(() => null)) as {
          error?: string;
          message?: string;
        } | null;
        throw new Error(
          errorPayload?.error ||
          errorPayload?.message ||
          `API responded with ${response.status}`,
        );
      }
      setProgress(72);
      const result = (await response.json()) as {
        tenders?: (Partial<Tender> & { fileIndex?: number })[];
        errors?: { image: number; error: string }[];
      };
      const extracted = result.tenders ?? [];
      const failedImages = result.errors ?? [];
      if (!extracted.length)
        throw new Error(
          failedImages.map((f) => `image ${f.image}: ${f.error}`).join("; ") ||
            "The API returned no tender records.",
        );

      const completeExtracted = extracted.map((tender) =>
        completeTender({
          ...tender,
          country: tender.country || countryCode,
          sourceId: tender.sourceId ?? (Number(sourceId) || 0),
          entityName: tender.entityName || (tender as any).entity || "",
          imageUrl:
            uploadedImagePreviews[tender.fileIndex ?? 0] || tender.attachment,
        }),
      );

      // Save every extracted row; the DB assigns sequential ids (1, 2, 3 ...).
      const previewByAttachment = new Map<string, string | undefined>();
      for (const t of completeExtracted) {
        const saveRes = await fetch("/api/tenders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(t),
        });
        const saved = (await saveRes.json().catch(() => ({}))) as { id?: number };
        if (t.attachment) previewByAttachment.set(t.attachment, t.imageUrl);
        if (saved.id) t.id = Number(saved.id);
      }
      setProgress(90);

      // Re-read from the DB for canonical ordering + joined entity/source names,
      // then re-attach the local base64 previews for a crisp modal image.
      const fresh = (await (await fetch("/api/tenders")).json()) as Tender[];
      const merged = fresh.map((r) =>
        completeTender({
          ...r,
          imageUrl:
            previewByAttachment.get(r.attachment || "") || r.imageUrl || r.attachment,
        }),
      );
      setTenders(merged);

      const firstId = completeExtracted[0]?.id ?? 0;
      const focus = merged.find((r) => r.id === firstId) ?? merged[merged.length - 1];
      if (focus) {
        setSelected(focus);
        setEditingTenderId(focus.id);
      }
      setTenderTab("review");
      setProgress(100);
      // Show the extraction summary; the user presses OK to continue.
      setShowUpload(false);
      setFiles([]);
      setUploadedImagePreviews([]);
      setExtractionSummary({
        tenders: completeExtracted.length,
        images: files.length,
        failed: failedImages.length,
        firstId,
      });
      setTimeout(() => setProgress(0), 400);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown API error";
      setUploadError(
        `Extraction failed: ${message}. No tender was added to the database.`,
      );
      setProgress(100);
    }
  };
  const exportCsv = () => {
    const headers = [
      "tender_id",
      "tender_number",
      "tndr_name_en",
      "tndr_name_ar",
      "country",
      "issuing_entity",
      "tender_status",
      "notice_type",
      "publish_date",
      "deadline",
      "tender_price",
      "category_id",
      "source",
      "review_state",
      "bid_bond",
      "qualifications",
      "submission_location",
      "description_en",
      "description_ar",
      "confidence",
      "uploaded_at",
    ];
    const rows = filtered.map((tender) => [
      tender.id,
      tender.tenderNumber,
      tender.tndrNameEn,
      tender.tndrNameAr,
      tender.country,
      tender.entityName,
      tender.tenderStatus,
      tender.noticeType,
      tender.publishDate,
      tender.deadline,
      tender.tenderPrice,
      tender.categoryId,
      tender.sourceName || sourceLabel(tender.sourceId),
      tender.reviewState,
      tender.bidBond ?? "",
      tender.qualifications ?? "",
      tender.submissionLocation ?? "",
      tender.descriptionEn ?? "",
      tender.descriptionAr ?? "",
      tender.confidence,
      formatUploadDate(tender.uploadedAt),
    ]);
    const csv = [headers, ...rows]
      .map((row) =>
        row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(","),
      )
      .join("\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }),
    );
    link.download = `${activeCountry.name.toLowerCase().replace(/\s+/g, "-")}-tenders.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const updateTender = (id: number, field: string, value: string) => {
    const numericFields = ["categoryId", "entityId", "sourceId", "confidence"];
    const nextValue = numericFields.includes(field)
      ? Number(value) || 0
      : value;
    setTenderEdits((prev) => ({
      ...prev,
      [id]: { ...(prev[id] || {}), [field]: nextValue },
    }));
    const updated: any = { ...selected };
    updated[field] = nextValue;
    if (field === "sourceId")
      updated.sourceName = sourceLabel(nextValue as number);
    setSelected(updated);
  };

  const saveTenderEdits = async (id: number) => {
    const edits = tenderEdits[id];
    const updatedTender = { ...selected, ...(edits || {}) };
    try {
      const res = await fetch("/api/tenders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updatedTender),
      });
      const saved = (await res.json().catch(() => ({}))) as { id?: number };
      if (saved.id && !updatedTender.id) updatedTender.id = Number(saved.id);
    } catch (err) {
      console.error("Failed to save to DB:", err);
    }
    setSelected(completeTender(updatedTender));
    setTenderEdits((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setEditingTenderId(null);
    await refreshTenders();
  };

  const approveTender = async () => {
    const currentIndex = reviewTenders.findIndex((t) => t.id === selected.id);
    const nextId = reviewTenders[currentIndex + 1]?.id;
    const updatedTender: Tender = { ...selected, reviewState: "Approved" };

    try {
      await fetch("/api/tenders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(updatedTender),
      });
      await fetch("/api/approve-tender", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...updatedTender,
          approvedAt: new Date().toISOString(),
        }),
      }).catch(() => undefined);

      setTenders((current) =>
        current.map((t) => (t.id === selected.id ? updatedTender : t)),
      );

      if (nextId != null) {
        const next = tenders.find((t) => t.id === nextId);
        if (next) {
          setSelected(next);
          setEditingTenderId(next.id);
        }
      } else {
        setShowDetailModal(false);
        setEditingTenderId(null);
        setTenderTab("approved");
      }
    } catch (err) {
      console.error("Approval failed:", err);
      alert("Failed to approve tender. Ensure the API is running.");
    }
  };

  const missingFieldsFor = (t: Tender) => {
    const missing: string[] = [];
    if (!t.tndrNameEn?.trim() && !t.tndrNameAr?.trim())
      missing.push(text(language, "Tender name", "اسم العطاء"));
    if (!t.entityName?.trim())
      missing.push(text(language, "Issuing entity", "الجهة المصدرة"));
    return missing;
  };

  return (
    <div
      className={`app-shell ${files.length ? "has-upload" : ""}`}
      dir={language === "ar" ? "rtl" : "ltr"}
    >
      <header className="topbar">
        <div className="logo">
          <span>T</span>
          <strong>{brandName}</strong>
        </div>
        <div className="topbar-center">
          <CountryPicker
            selected={activeCountry}
            language={language}
            onLanguageChange={setLanguage}
            onSelect={(country) => setCountryCode(country.code)}
          />
        </div>
      </header>

      <div className="page-layout">
        <main className="main-content">
          <div className="content-wrap">
            <section className="hero">
              <div>
                <p className="eyebrow">
                  {activeCountry.flag} {activeCountry.name}
                </p>
                <h1>{brandName} {text(language, "Database", "قاعدة البيانات")}</h1>
                <p>{text(language, "Upload images to extract tenders automatically.", "ارفع الصور لاستخراج العطاءات تلقائياً.")}</p>
              </div>
              <button
                className="primary-button"
                onClick={openUploader}
              >
                <UploadCloud size={17} /> {text(language, "Upload Images", "رفع الصور")}
              </button>
            </section>

            <section className="upload-center">
              <div>
                <h2>{text(language, "Upload tender images", "رفع صور العطاءات")}</h2>
                <p>{text(language, "Drop a source image here. Each tender found becomes a row.", "اسحب صورة المصدر هنا. كل عطاء يتم العثور عليه سيظهر في صف.")}</p>
              </div>
              <label
                className={`center-drop-zone ${isDragging ? "dragging" : ""}`}
                onDragOver={(event) => {
                  event.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
              >
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleInput}
                />
                <UploadCloud size={27} />
                <span>
                  {files.length
                    ? `${files.length} image${files.length > 1 ? "s" : ""} selected`
                    : text(language, "Drag and drop image files here", "اسحب الصور وأفلتها هنا")}
                </span>
                <button
                  type="button"
                  className="primary-button"
                  onClick={(event) => {
                    event.preventDefault();
                    setShowUpload(true);
                  }}
                >
                  {text(language, "Choose images", "اختيار الصور")}
                </button>
              </label>

              {uploadedImagePreviews.length > 0 && (
                <div className="image-preview-section">
                  {uploadedImagePreviews.map((preview, index) => (
                    <img key={preview} src={preview} alt={`Uploaded preview ${index + 1}`} className="preview-image" />
                  ))}
                </div>
              )}

              <div className="center-source">
                <span>image_source</span>
                <select
                  value={sourceId}
                  onChange={(event) => setSourceId(event.target.value)}
                >
                  <option value="" disabled>
                    {text(language, "— Pick a source —", "— اختر مصدراً —")}
                  </option>
                  {sources.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {language === "ar" ? s.name_ar : s.name_en}
                    </option>
                  ))}
                </select>
              </div>
            </section>

            <section className="table-panel">
              {/* Status Tabs */}
              <div className="tender-tabs">
                <button
                  className={`tender-tab ${tenderTab === "review" ? "active" : ""}`}
                  onClick={() => setTenderTab("review")}
                >
                  {text(language, "Under Review", "قيد المراجعة")}
                  <span className="tab-badge tab-badge-review">{reviewTenders.length}</span>
                </button>
                <button
                  className={`tender-tab ${tenderTab === "approved" ? "active" : ""}`}
                  onClick={() => setTenderTab("approved")}
                >
                  {text(language, "Approved", "معتمد")}
                  <span className="tab-badge tab-badge-approved">{approvedTenders.length}</span>
                </button>
                <div className="tender-tabs-toolbar">
                  <div className="search-wrap">
                    <Search size={16} />
                    <input
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder={text(language, "Search tenders", "البحث في العطاءات")}
                    />
                  </div>
                  <button
                    className={`filter-button ${showFilter ? "active" : ""}`}
                    onClick={() => setShowFilter(!showFilter)}
                  >
                    <Filter size={15} /> {text(language, "Filter", "تصفية")}
                  </button>
                  <button className="export-button" onClick={exportCsv}>
                    <Download size={14} /> {text(language, "Export CSV", "تصدير CSV")}
                  </button>
                </div>
              </div>

              {showFilter && (
                <div className="filter-menu">
                  <label>
                    {text(language, "Category", "الفئة")}
                    <select
                      value={categoryFilter}
                      onChange={(event) => setCategoryFilter(event.target.value)}
                    >
                      <option value="All">{text(language, "All categories", "كل الفئات")}</option>
                      {categories.map((category) => (
                        <option key={category.id} value={category.id}>
                          {category.id} · {category.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button onClick={() => setCategoryFilter("All")}>
                    {text(language, "Clear filters", "مسح التصفية")}
                  </button>
                </div>
              )}

              <div className="table-scroll">
                <table className="database-table">
                  <thead>
                    <tr>
                      <th>{columnLabel("tender_id")}</th>
                      <th>{columnLabel("tndr_name_en")}</th>
                      <th>{columnLabel("issuing_entity")}</th>
                      <th>{columnLabel("tender_status")}</th>
                      <th>{columnLabel("notice_type")}</th>
                      <th>{columnLabel("publish_date")}</th>
                      <th>{columnLabel("deadline")}</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody className="card-table-body">
                    {tabTenders.map((tender) => (
                      <tr
                        key={tender.id}
                        onClick={() => {
                          setSelected(tender);
                          setEditingTenderId(tender.id);
                          setShowDetailModal(true);
                        }}
                        className={
                          selected.id === tender.id ? "selected-row" : ""
                        }
                      >
                        <td colSpan={8}>
                          <div className="tender-card">
                            <div className="card-topline">
                              <strong className="id-cell">#{tender.id || "—"}</strong>
                              <span
                                className={`status ${tender.reviewState.toLowerCase()}`}
                              >
                                <i />
                                {reviewStateText(language, tender.reviewState)}
                              </span>
                              <span className="source-pill">
                                <Tag size={13} />
                                {tenderStatusText(language, tender.tenderStatus)}
                              </span>
                              <span className="source-pill">
                                <ImageIcon size={13} />
                                {tender.sourceName || sourceLabel(tender.sourceId) || "—"}
                              </span>
                              <div className="row-actions">
                                <button
                                  className="row-action"
                                  aria-label={text(language, "View tender in edit mode", "عرض العطاء وتعديله")}
                                  title={text(language, "View tender in edit mode", "عرض العطاء وتعديله")}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setSelected(tender);
                                    setEditingTenderId(tender.id);
                                    setShowDetailModal(true);
                                  }}
                                >
                                  <Edit3 size={17} />
                                  <span>{text(language, "Review tender", "مراجعة العطاء")}</span>
                                </button>
                              </div>
                            </div>
                            <div className="card-titles">
                              <div className="card-title-arabic">
                                <span>{columnLabel("tndr_name_ar")}</span>
                                <strong>{tender.tndrNameAr || "—"}</strong>
                              </div>
                              <div className="card-title-english">
                                <span>{columnLabel("tndr_name_en")}</span>
                                <strong>{tender.tndrNameEn || "—"}</strong>
                              </div>
                            </div>
                            <div className="card-fields">
                              <Field
                                label="tender_number"
                                value={tender.tenderNumber || "—"}
                              />
                              <Field
                                label="issuing_entity"
                                value={tender.entityName || "—"}
                              />
                              <Field
                                label="notice_type"
                                value={noticeTypeText(language, tender.noticeType)}
                              />
                              <Field
                                label="publish_date"
                                value={tender.publishDate || "—"}
                              />
                              <Field
                                label="deadline"
                                value={tender.deadline || "—"}
                              />
                              <Field
                                label="tender_price"
                                value={tender.tenderPrice || "—"}
                              />
                              <Field
                                label="category_id"
                                value={`${tender.categoryId} · ${categories.find(
                                  (category) =>
                                    category.id === tender.categoryId
                                )?.name ?? "Miscellaneous"
                                  }`}
                              />
                            </div>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!tabTenders.length && (
                  <div className="empty-state">
                    {tenderTab === "approved"
                      ? text(language, "No approved tenders yet. Publish some to see them here.", "لا توجد عطاءات معتمدة بعد. انشر بعضها لترى النتائج هنا.")
                      : <>{text(language, "No tenders under review for", "لا توجد عطاءات قيد المراجعة لـ")} {activeCountry.name}.</>}
                  </div>
                )}
              </div>
            </section>
          </div>
        </main>
      </div>
      {/* Processing Overlay */}
      {progress > 0 && progress < 100 && (
        <div className="processing-overlay">
          <div className="processing-spinner">
            <Loader size={48} className="spin" />
            <h3>{text(language, "Processing Tender Image", "جارٍ معالجة صورة العطاء")}</h3>
            <p>{progress}% {text(language, "Complete", "مكتمل")}</p>
            <div className="progress-bar">
              <span style={{ width: `${progress}%` }} />
            </div>
          </div>
        </div>
      )}

      {/* Tender Detail Modal — clicking the backdrop does NOT close it;
          use the X button (or the nav arrows) to leave. */}
      {showDetailModal && (
        <div className="modal-backdrop">
          {/* Prev arrow */}
          {tabTenders.findIndex((t) => t.id === selected.id) > 0 && (
            <button
              className="modal-nav-arrow modal-nav-prev"
              onClick={(e) => {
                e.stopPropagation();
                const idx = tabTenders.findIndex((t) => t.id === selected.id);
                const prev = tabTenders[idx - 1];
                if (prev) { setSelected(prev); setEditingTenderId(prev.id); }
              }}
              title={text(language, "Previous tender", "العطاء السابق")}
            >
              <ArrowLeft size={22} />
            </button>
          )}
          {/* Next arrow */}
          {tabTenders.findIndex((t) => t.id === selected.id) < tabTenders.length - 1 && (
            <button
              className="modal-nav-arrow modal-nav-next"
              onClick={(e) => {
                e.stopPropagation();
                const idx = tabTenders.findIndex((t) => t.id === selected.id);
                const next = tabTenders[idx + 1];
                if (next) { setSelected(next); setEditingTenderId(next.id); }
              }}
              title={text(language, "Next tender", "العطاء التالي")}
            >
              <ArrowRight size={22} />
            </button>
          )}
          <div className="detail-modal" onClick={(e) => e.stopPropagation()}>
            <button
              className="close-button"
              onClick={() => setShowDetailModal(false)}
            >
              <X size={19} />
            </button>

            <div
              className={`modal-image ${selected.imageUrl ? "clickable" : ""}`}
              onClick={() => selected.imageUrl && setFullScreenImage(selected.imageUrl)}
              role={selected.imageUrl ? "button" : undefined}
              tabIndex={selected.imageUrl ? 0 : -1}
              title={selected.imageUrl ? "View full image" : undefined}
              onKeyDown={(event) => {
                if (selected.imageUrl && (event.key === "Enter" || event.key === " ")) {
                  setFullScreenImage(selected.imageUrl);
                }
              }}
            >
              {selected.imageUrl ? (
                <>
                  <img src={selected.imageUrl} alt="Tender source" />
                  <span className="image-watermark">{brandName}</span>
                  <span className="image-view-hint">{text(language, "Click to view full image", "اضغط لعرض الصورة كاملة")}</span>
                </>
              ) : (
                <FileImage size={42} aria-label="No source image" />
              )}
            </div>

            <div className="modal-content">
              <div className="modal-header">
                <div className="bilingual-title">
                  <h2>{selected.tndrNameEn || text(language, "Untitled tender", "عطاء بدون عنوان")}</h2>
                  <p dir="rtl" style={{ fontFamily: "'Cairo', sans-serif" }}>{selected.tndrNameAr || "لا يوجد عنوان عربي"}</p>
                </div>
                {editingTenderId !== selected.id && (
                  <button
                    className="edit-button"
                    onClick={() => setEditingTenderId(selected.id)}
                  >
                    <Edit2 size={16} /> {text(language, "Edit", "تعديل")}
                  </button>
                )}
              </div>

              <div className="modal-fields">
                {editingTenderId === selected.id ? (
                  <>
                    <div className="edit-field">
                      <label>{text(language, "Tender number", "رقم العطاء")}</label>
                      <input type="text" value={selected.tenderNumber} onChange={(e) => updateTender(selected.id, "tenderNumber", e.target.value)} />
                    </div>
                    <div className="edit-field">
                      <label>{text(language, "Tender status", "حالة العطاء")}</label>
                      <select value={selected.tenderStatus} onChange={(e) => updateTender(selected.id, "tenderStatus", e.target.value)}>
                        {TENDER_STATUSES.map((s) => (
                          <option key={s.value} value={s.value}>
                            {language === "ar" ? `${s.ar} — ${s.en}` : `${s.en} — ${s.ar}`}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className={`edit-field edit-field-wide${!selected.tndrNameEn?.trim() && !selected.tndrNameAr?.trim() ? " edit-field-warn" : ""}`}>
                      <label>
                        {text(language, "Tender name (English)", "اسم العطاء (إنجليزي)")}
                        {!selected.tndrNameEn?.trim() && !selected.tndrNameAr?.trim() && <span className="field-warn-badge"><AlertCircle size={11} /> {text(language, "Required", "مطلوب")}</span>}
                      </label>
                      <input type="text" value={selected.tndrNameEn} onChange={(e) => updateTender(selected.id, "tndrNameEn", e.target.value)} />
                    </div>
                    <div className="edit-field edit-field-wide" dir="rtl">
                      <label>اسم العطاء (عربي)</label>
                      <input type="text" value={selected.tndrNameAr} onChange={(e) => updateTender(selected.id, "tndrNameAr", e.target.value)} />
                    </div>
                    <div className={`edit-field${!selected.entityName?.trim() ? " edit-field-warn" : ""}`}>
                      <label>
                        {text(language, "Issuing entity", "الجهة المصدرة")}
                        {!selected.entityName?.trim() && <span className="field-warn-badge"><AlertCircle size={11} /> {text(language, "Required", "مطلوب")}</span>}
                      </label>
                      <input type="text" list="entities-list" value={selected.entityName} onChange={(e) => updateTender(selected.id, "entityName", e.target.value)} />
                      <datalist id="entities-list">
                        {entities.map((en) => (
                          <option key={en.id} value={language === "ar" ? en.name_ar : en.name_en} />
                        ))}
                      </datalist>
                    </div>
                    <div className="edit-field">
                      <label>{text(language, "Notice type", "نوع العطاء")}</label>
                      <select value={selected.noticeType} onChange={(e) => updateTender(selected.id, "noticeType", e.target.value)}>
                        {NOTICE_TYPES.map((n) => (
                          <option key={n.ar} value={n.ar}>
                            {language === "ar" ? `${n.ar} — ${n.en}` : `${n.en} — ${n.ar}`}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="edit-field"><label>{text(language, "Publish date", "تاريخ النشر")}</label><input type="text" value={selected.publishDate} onChange={(e) => updateTender(selected.id, "publishDate", e.target.value)} /></div>
                    <div className="edit-field"><label>{text(language, "Deadline", "الموعد النهائي")}</label><input type="text" value={selected.deadline} onChange={(e) => updateTender(selected.id, "deadline", e.target.value)} /></div>
                    <div className="edit-field"><label>{text(language, "Tender price", "سعر العطاء")}</label><input type="text" value={selected.tenderPrice} onChange={(e) => updateTender(selected.id, "tenderPrice", e.target.value)} /></div>
                    <div className="edit-field">
                      <label>{text(language, "Source", "المصدر")}</label>
                      <select value={selected.sourceId ? String(selected.sourceId) : "0"} onChange={(e) => updateTender(selected.id, "sourceId", e.target.value)}>
                        <option value="0">{text(language, "— None —", "— لا يوجد —")}</option>
                        {sources.map((s) => (
                          <option key={s.id} value={String(s.id)}>
                            {language === "ar" ? s.name_ar : s.name_en}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="edit-field"><label>{text(language, "Country", "الدولة")}</label><input type="text" value={selected.country} onChange={(e) => updateTender(selected.id, "country", e.target.value)} /></div>
                    <div className="edit-field edit-field-wide">
                      <label>{text(language, "Category", "الفئة")}</label>
                      <CategoryTreeSelect
                        value={selected.categoryId}
                        onChange={(id) => updateTender(selected.id, "categoryId", String(id))}
                        language={language}
                      />
                    </div>
                    <div className="edit-field"><label>{text(language, "Bid bond", "كفالة العطاء")}</label><input type="text" value={selected.bidBond ?? ""} onChange={(e) => updateTender(selected.id, "bidBond", e.target.value)} /></div>
                    <div className="edit-field"><label>{text(language, "Submission location", "مكان التقديم")}</label><input type="text" value={selected.submissionLocation ?? ""} onChange={(e) => updateTender(selected.id, "submissionLocation", e.target.value)} /></div>
                    <div className="edit-field edit-field-wide"><label>{text(language, "Qualifications", "المؤهلات المطلوبة")}</label><textarea value={selected.qualifications ?? ""} onChange={(e) => updateTender(selected.id, "qualifications", e.target.value)} /></div>
                    <div className="edit-field edit-field-wide"><label>{text(language, "Description (English)", "الوصف (إنجليزي)")}</label><textarea value={selected.descriptionEn ?? ""} onChange={(e) => updateTender(selected.id, "descriptionEn", e.target.value)} /></div>
                    <div className="edit-field edit-field-wide" dir="rtl"><label>الوصف (عربي)</label><textarea value={selected.descriptionAr ?? ""} onChange={(e) => updateTender(selected.id, "descriptionAr", e.target.value)} /></div>
                  </>
                ) : (
                  <>
                    <Field label="tender_id" value={selected.id ? `#${selected.id}` : "—"} />
                    <Field label="tender_number" value={selected.tenderNumber || "—"} />
                    <Field label="tndr_name_en" value={selected.tndrNameEn || "—"} />
                    <Field label="tndr_name_ar" value={selected.tndrNameAr || "—"} />
                    {(() => {
                      const entityMissing = !selected.entityName?.trim();
                      return (
                        <div className={entityMissing ? "detail-field-missing" : ""}>
                          <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                            {columnLabel("issuing_entity")}
                            {entityMissing && <span className="field-warn-badge" style={{ marginLeft: 6 }}><AlertCircle size={10} /> {text(language, "Missing — edit to fill in", "مفقود — عدل للإكمال")}</span>}
                          </span>
                          <strong style={{ color: entityMissing ? "#c0723a" : undefined }}>{entityMissing ? "—" : selected.entityName}</strong>
                        </div>
                      );
                    })()}
                    <Field label="tender_status" value={tenderStatusText(language, selected.tenderStatus)} />
                    <Field label="notice_type" value={noticeTypeText(language, selected.noticeType)} />
                    <Field label="publish_date" value={selected.publishDate || "—"} />
                    <Field label="deadline" value={selected.deadline || "—"} />
                    <Field label="tender_price" value={selected.tenderPrice || "—"} />
                    <Field label="category_id" value={`${selected.categoryId} · ${getCategoryLabel(selected.categoryId, language)}`} />
                    <Field label="source" value={selected.sourceName || sourceLabel(selected.sourceId) || "—"} />
                    <Field label="country" value={selected.country || "—"} />
                    <Field label="review_state" value={reviewStateText(language, selected.reviewState)} />
                    <Field label="bid_bond" value={selected.bidBond || "—"} />
                    <Field label="qualifications" value={selected.qualifications || "—"} />
                    <Field label="submission_location" value={selected.submissionLocation || "—"} />
                    <Field label="description_en" value={selected.descriptionEn || "—"} />
                    <Field label="description_ar" value={selected.descriptionAr || "—"} />
                    <Field label="uploaded_at" value={formatUploadDate(selected.uploadedAt)} />
                  </>
                )}
              </div>

              {selected.confidence > 0 && (
                <div className="confidence">
                  <span>AI Extraction Confidence</span>
                  <strong>{selected.confidence}%</strong>
                </div>
              )}
              <div className="modal-action-bar">
                {editingTenderId === selected.id && (
                  <button
                    className="save-compact"
                    onClick={() => saveTenderEdits(selected.id)}
                    title={text(language, "Save changes", "حفظ التغييرات")}
                  >
                    <Save size={14} /> {text(language, "Save", "حفظ")}
                  </button>
                )}
                {(() => {
                  const missing = missingFieldsFor(selected);
                  const incomplete = missing.length > 0;
                  return (
                    <button
                      className={`publish-button${incomplete ? " publish-button--warn" : ""}`}
                      onClick={approveTender}
                      title={
                        incomplete
                          ? `${text(language, "Some fields are still empty:", "بعض الحقول فارغة:")} ${missing.join(", ")}`
                          : text(language, "Publish tender", "نشر العطاء")
                      }
                    >
                      <Send size={15} />
                      {language === "ar" ? "نشر" : "Publish"}
                    </button>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
      )}
      {showUpload && (
        <div className="modal-backdrop">
          <div className="upload-modal">
            <div className="modal-header">
              <div>
                <span className="eyebrow">
                  {text(language, "UPLOAD TENDER", "رفع العطاء")} · {activeCountry.flag} {activeCountry.name}
                </span>
                <h2>{text(language, "Upload tender image", "رفع صورة العطاء")}</h2>
              </div>
              <button
                className="close-button"
                onClick={() => setShowUpload(false)}
              >
                <X size={19} />
              </button>
            </div>
            <label
              className={`drop-zone ${isDragging ? "dragging" : ""}`}
              onDragOver={(event) => {
                event.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
            >
              <input
                type="file"
                accept="image/*"
                multiple
                onChange={handleInput}
              />
              <UploadCloud size={32} />
              <strong>
                {files.length
                  ? `${files.length} ${text(language, "image(s) ready", "صورة جاهزة")}`
                  : text(language, "Drag and drop tender images here", "اسحب صور العطاءات وأفلتها هنا")}
              </strong>
              <span>
                {text(language, "Multiple tenders in one image will be separated into individual records.", "سيتم فصل العطاءات المتعددة في الصورة الواحدة إلى سجلات منفصلة.")}
              </span>
              <em>Browse files</em>
            </label>

            {uploadedImagePreviews.length > 0 && (
              <div className="upload-preview">
                {uploadedImagePreviews.map((preview, index) => (
                  <img key={preview} src={preview} alt={`Preview ${index + 1}`} />
                ))}
              </div>
            )}

            <div className={`source-card${!sourceId ? " source-card-empty" : ""}`}>
              <div className="source-card-label">
                <AlertCircle size={15} className="source-card-icon" />
                <div>
                  <strong>{text(language, "Select image source", "حدد مصدر الصورة")}</strong>
                  <p>
                    {!sourceId
                      ? text(language, "⚠ You must select a source before extracting.", "⚠ يجب تحديد مصدر قبل الاستخراج.")
                      : text(language, "Which source did this image come from? This is required for proper classification.", "من أي مصدر جاءت هذه الصورة؟ هذا مطلوب للتصنيف الصحيح.")}
                  </p>
                </div>
              </div>
              <select
                className={`source-card-select${!sourceId ? " source-card-select-empty" : ""}`}
                value={sourceId}
                onChange={(event) => setSourceId(event.target.value)}
              >
                <option value="" disabled>
                  {text(language, "— Pick a source —", "— اختر مصدراً —")}
                </option>
                {sources.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {language === "ar" ? s.name_ar : s.name_en}
                  </option>
                ))}
              </select>
            </div>

            {files.length > 0 && (
              <div className="file-list">
                {files.map((file) => (
                  <div key={file.name}>
                    <FileImage size={15} />
                    <span>{file.name}</span>
                    <Check size={15} />
                  </div>
                ))}
              </div>
            )}

            {uploadError && (
              <div className="api-error">
                <AlertCircle size={16} />
                <span>{uploadError}</span>
              </div>
            )}

            {progress > 0 && progress < 100 && (
              <div className="process-box">
                <div>
                  <span>
                    {progress < 100
                      ? text(language, "Reading Arabic and English tender fields", "جارٍ قراءة حقول العطاء بالعربية والإنجليزية")
                      : uploadError
                        ? text(language, "Extraction stopped", "توقف الاستخراج")
                        : text(language, "Extraction complete", "اكتمل الاستخراج")}
                  </span>
                  <strong>{progress}%</strong>
                </div>
                <div className="progress">
                  <span style={{ width: `${progress}%` }} />
                </div>
              </div>
            )}

            <button
              className="primary-button full-width"
              disabled={!files.length || !sourceId || (progress > 0 && progress < 100)}
              onClick={processFiles}
            >
              {progress > 0 && progress < 100
                ? text(language, "Processing image...", "جارٍ معالجة الصورة...")
                : !sourceId
                  ? text(language, "Select a source first", "اختر مصدراً أولاً")
                  : text(language, "Extract tenders", "استخراج العطاءات")}{" "}
              <ArrowLeft size={16} />
            </button>
          </div>
        </div>
      )}
      {extractionSummary && (
        <div className="modal-backdrop" onClick={() => setExtractionSummary(null)}>
          <div className="summary-modal" onClick={(e) => e.stopPropagation()}>
            <button
              className="close-button"
              onClick={() => setExtractionSummary(null)}
              aria-label={text(language, "Close", "إغلاق")}
            >
              <X size={18} />
            </button>
            <div className="summary-badge">
              <CheckCircle2 size={34} />
            </div>
            <h2>{text(language, "Extraction complete", "اكتمل الاستخراج")}</h2>
            <p>
              {language === "ar"
                ? `تم استخراج ${extractionSummary.tenders} عطاء من ${extractionSummary.images} صورة وحفظها في قاعدة البيانات.`
                : `${extractionSummary.tenders} tender${extractionSummary.tenders === 1 ? "" : "s"} extracted from ${extractionSummary.images} image${extractionSummary.images === 1 ? "" : "s"} and saved to the database.`}
            </p>
            <div className="summary-stats">
              <div className="summary-stat">
                <FileStack size={18} />
                <strong>{extractionSummary.tenders}</strong>
                <span>{text(language, "Tenders", "عطاءات")}</span>
              </div>
              <div className="summary-stat">
                <ImageIcon size={18} />
                <strong>{extractionSummary.images - extractionSummary.failed}</strong>
                <span>{text(language, "Images read", "صور مقروءة")}</span>
              </div>
              <div className="summary-stat">
                <Sparkles size={18} />
                <strong>{text(language, "Review", "مراجعة")}</strong>
                <span>{text(language, "Status", "الحالة")}</span>
              </div>
            </div>
            {extractionSummary.failed > 0 && (
              <div className="summary-warn">
                <AlertCircle size={13} />
                {language === "ar"
                  ? `تعذّر قراءة ${extractionSummary.failed} صورة. أعد رفعها أو قصّها إلى أجزاء أصغر.`
                  : `${extractionSummary.failed} image${extractionSummary.failed === 1 ? "" : "s"} could not be read — re-upload or split into smaller crops.`}
              </div>
            )}
            <div className="summary-actions">
              <button
                className="primary-button full-width"
                onClick={() => {
                  const target =
                    tenders.find((t) => t.id === extractionSummary.firstId) ??
                    tenders[tenders.length - 1];
                  setExtractionSummary(null);
                  if (target) {
                    setSelected(target);
                    setEditingTenderId(target.id);
                    setShowDetailModal(true);
                  }
                }}
              >
                {text(language, "OK — review tenders", "حسناً — مراجعة العطاءات")}
              </button>
              <button
                className="summary-dismiss"
                onClick={() => setExtractionSummary(null)}
              >
                {text(language, "Stay on the list", "البقاء في القائمة")}
              </button>
            </div>
          </div>
        </div>
      )}
      {fullScreenImage && (
        <div
          className="image-lightbox"
          onClick={() => setFullScreenImage(null)}
        >
          <button onClick={() => setFullScreenImage(null)}>
            <X size={20} />
          </button>
          <img src={fullScreenImage} alt="Full-screen tender source" />
          <span className="fullscreen-watermark">{brandName}</span>
        </div>
      )}
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <span>{columnLabel(label)}</span>
      <strong>{value}</strong>
    </div>
  );
}
function CountryPicker({
  selected,
  language,
  onLanguageChange,
  onSelect,
}: {
  selected: Country;
  language: "en" | "ar";
  onLanguageChange: (language: "en" | "ar") => void;
  onSelect: (country: Country) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Close the region selector when clicking anywhere outside it.
  useEffect(() => {
    if (!open) return;
    const handlePointer = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  return (
    <div className="country-picker" ref={ref}>
      <button
        className="country-picker-button"
        onClick={() => setOpen((isOpen) => !isOpen)}
        aria-expanded={open}
        aria-label={text(language, "Select region and language", "اختيار المنطقة واللغة")}
      >
        <img
          className="country-flag-image"
          src={`https://flagcdn.com/24x18/${selected.code.toLowerCase()}.png`}
          alt=""
        />
        <strong>{selected.name}</strong>
        <span className="country-language">{language === "en" ? "ENGLISH" : "العربية"}</span>
        <ChevronDown size={16} />
      </button>
      {open && (
        <div className="country-picker-menu">
          <div className="country-picker-title">
            <Globe2 size={36} />
            <div>
              <strong>{text(language, "Select your region", "اختر المنطقة")}</strong>
              <small>{text(language, "Choose country and preferred language", "اختر الدولة واللغة المفضلة")}</small>
            </div>
          </div>
          <div className="country-picker-list">
            {countries.map((country) => (
              <button
                key={country.code}
                className={country.code === selected.code ? "selected" : ""}
                onClick={() => {
                  onSelect(country);
                  setOpen(false);
                }}
              >
                <img
                  className="country-flag-image"
                  src={`https://flagcdn.com/24x18/${country.code.toLowerCase()}.png`}
                  alt=""
                />
                <span>{country.name}</span>
                {country.code === selected.code && <Check size={16} />}
              </button>
            ))}
          </div>
          <div className="country-picker-languages">
            <strong>{text(language, "Select Language", "اختيار اللغة")}</strong>
            <button
              className={language === "en" ? "selected" : ""}
              onClick={() => onLanguageChange("en")}
            >
              English
            </button>
            <button
              className={language === "ar" ? "selected" : ""}
              onClick={() => onLanguageChange("ar")}
              dir="rtl"
            >
              العربية
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
