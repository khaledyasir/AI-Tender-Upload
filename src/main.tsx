import { ChangeEvent, DragEvent, FormEvent, useMemo, useRef, useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Eye,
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
  FileText,
  Sparkles,
  Lock,
  Paperclip,
  History,
  PlayCircle,
  Clock,
  Timer,
  CheckSquare,
  Square,
  Trash2,
} from "lucide-react";
import "./styles.css";
import { CategoryMultiSelect, getCategoryLabel, getParentId } from "./CategoryTreeSelect";
import { SearchSelect, SearchItem } from "./SearchSelect";
import { clearToken, getToken, getUser, getAvatar, setAvatar, getRole, hasRole } from "./auth";
import { loadDraft, saveDraft, clearDraft } from "./drafts";
import { CountryPicker } from "./CountryPicker";
import { ProfileMenu } from "./ProfileMenu";
import { Profile } from "./Profile";
import { Usage } from "./Usage";
import { Users } from "./Users";
import { Login } from "./Login";
import { Scheduled } from "./Scheduled";
import {
  Country,
  Category,
  ReviewState,
  TenderStatus,
  Tender,
  QueueItem,
  SourceRow,
  EntityRow,
  AdType,
  TENDER_STATUSES,
  setAdTypes,
  fieldIsEmpty,
  HARD_FIELDS,
  columnLabel,
  text,
  reviewStateText,
  tenderStatusText,
  noticeTypeText,
  countries,
  categories,
  todayISO,
  toISODate,
  extractLinks,
  emptyTender,
  completeTender,
  isImageSrc,
  REQUIRED_FIELDS,
  formatUploadDate,
  timeAgo,
} from "./lib";
import pkg from "../package.json";

const MAX_QUEUE = 250; // bookmark-batch queue cap

// ISO dates compare as strings. A bound is only active when set; a tender with no
// readable date can't be placed in a range, so it's hidden while one is active.
const inRange = (d: string, from: string, to: string) => (!from && !to) || (!!d && (!from || d >= from) && (!to || d <= to));

// Local-calendar YYYY-MM-DD, `n` days from today (negative = past).
const dayISO = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString("sv-SE");
};

// One date-range group in the Filter panel: from -> to inputs plus one-click presets.
function DateRangeCard({ icon, title, from, to, onChange, language }: {
  icon: React.ReactNode; title: string; from: string; to: string;
  onChange: (from: string, to: string) => void; language: "en" | "ar";
}) {
  const presets: [string, string, number, number][] = [
    ["Today", "اليوم", 0, 0],
    ["Yesterday", "أمس", -1, -1],
    ["Last 7 days", "آخر ٧ أيام", -6, 0],
    ["Last 30 days", "آخر ٣٠ يوماً", -29, 0],
  ];
  return (
    <div className={`date-card${from || to ? " date-card--on" : ""}`}>
      <div className="date-card-head">
        {icon}
        <strong>{title}</strong>
        {(from || to) && (
          <button type="button" className="date-card-clear" onClick={() => onChange("", "")} title={text(language, "Clear", "مسح")}>
            <X size={13} />
          </button>
        )}
      </div>
      <div className="date-card-range">
        <input type="date" value={from} max={to || undefined} onChange={(e) => onChange(e.target.value, to)} aria-label={text(language, "From", "من")} />
        <ArrowRight size={14} className="date-card-arrow" />
        <input type="date" value={to} min={from || undefined} onChange={(e) => onChange(from, e.target.value)} aria-label={text(language, "To", "إلى")} />
      </div>
      <div className="date-card-presets">
        {presets.map(([en, ar, a, b]) => {
          const active = from === dayISO(a) && to === dayISO(b);
          return (
            <button key={en} type="button" className={active ? "on" : ""} onClick={() => onChange(dayISO(a), dayISO(b))}>
              {text(language, en, ar)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

type RunLogEntry = {
  url: string;
  status: QueueItem["status"];
  reason: string;
  tendersFound: number;
  tendersSaved: number;
  durationMs: number;
};

function App() {
  const [countryCode, setCountryCode] = useState("JO");
  const [language, setLanguage] = useState<"en" | "ar">("en");
  const [tenders, setTenders] = useState<Tender[]>([]);
  const [loadingTenders, setLoadingTenders] = useState(true);
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [adTypes, setAdTypeList] = useState<AdType[]>([]);
  const [sourcesVersion, setSourcesVersion] = useState(0); // bumped when an admin changes sources

  // The live ad-type list (IFB, RFQ, RFP, …) — once; the tender stores the id.
  useEffect(() => {
    fetch("/api/ad-types")
      .then((res) => res.json())
      .then((data) => {
        if (!Array.isArray(data)) return;
        setAdTypes(data);
        setAdTypeList(data);
      })
      .catch(() => undefined);
  }, []);

  // Only the selected country's tenders are held in memory / refetched.
  const tendersUrl = `/api/tenders?country=${countryCode}`;
  const refreshTenders = async () => {
    try {
      const data = await (await fetch(tendersUrl)).json();
      if (Array.isArray(data)) setTenders(data.map(completeTender));
    } catch (err) {
      console.error("Failed to refresh tenders:", err);
    }
  };

  // Fetch tenders on mount and whenever the country changes.
  useEffect(() => {
    let cancelled = false;
    setLoadingTenders(true);
    fetch(`/api/tenders?country=${countryCode}`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (Array.isArray(data)) setTenders(data.map(completeTender));
        else console.error("API returned an error instead of an array:", data);
      })
      .catch((err) => !cancelled && console.error("Failed to fetch tenders:", err))
      .finally(() => !cancelled && setLoadingTenders(false));
    return () => {
      cancelled = true;
    };
  }, [countryCode]);

  // Fetch reference data scoped to the selected region (country code).
  useEffect(() => {
    fetch(`/api/sources?countryCode=${countryCode}&limit=100`)
      .then((res) => res.json())
      .then((data) => Array.isArray(data) && setSources(data))
      .catch(() => setSources([]));
  }, [countryCode, sourcesVersion]);

  // Publisher type-ahead: ~8k live publishers, so search server-side instead of
  // loading them all. Scoped to the tender's own country.
  const searchEntities = (country: string) => async (q: string): Promise<SearchItem[]> => {
    const res = await fetch(
      `/api/entities?countryCode=${encodeURIComponent(country)}&q=${encodeURIComponent(q)}&limit=30`,
    );
    const rows = (await res.json()) as EntityRow[];
    if (!Array.isArray(rows)) return [];
    return rows.map((r) => ({
      id: r.id,
      primary: (language === "ar" ? r.name_ar || r.name_en : r.name_en || r.name_ar) || "—",
      secondary: language === "ar" ? r.name_en : r.name_ar,
      badge: r.live_id ? undefined : text(language, "pending", "معلّق"),
      data: r,
    }));
  };
  // Portals/newspapers are a short per-country list (already loaded) — filter locally.
  const searchSources = async (q: string): Promise<SearchItem[]> => {
    const n = q.trim().toLowerCase();
    return sources
      .filter((s) => !n || `${s.name_en} ${s.name_ar}`.toLowerCase().includes(n))
      .map((s) => ({
        id: s.id,
        primary: (language === "ar" ? s.name_ar || s.name_en : s.name_en || s.name_ar) || "—",
        secondary: language === "ar" ? s.name_en : s.name_ar,
        badge: s.live_id ? undefined : text(language, "pending", "معلّق"),
      }));
  };
  // A source is mandatory but the live list can be missing one: "Pending" creates (or
  // reuses) a pending source for the country so work isn't blocked. An admin later gives
  // it its live id (Profile → Sources) and the tenders already using it follow.
  const addPendingSource = async (nameEn: string, nameAr: string, region: string): Promise<SourceRow | null> => {
    try {
      const res = await fetch("/api/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name_en: nameEn, name_ar: nameAr, region }),
      });
      const row = (await res.json().catch(() => ({}))) as SourceRow & { error?: string };
      if (!res.ok || !row.id) throw new Error(row.error || `HTTP ${res.status}`);
      setSources((cur) => (cur.some((s) => s.id === row.id) ? cur : [...cur, row]));
      return row;
    } catch (err) {
      alert(`${text(language, "Could not add the source", "تعذرت إضافة المصدر")}: ${err instanceof Error ? err.message : "error"}`);
      return null;
    }
  };
  // Source picker + a "Pending" switch beside it. ON = this tender uses the country's pending
  // source (created/reused on demand); OFF clears it so a real source can be picked. The
  // switch is derived from the chosen source, so picking a listed source turns it off.
  const sourceField = (o: {
    value: number;
    label: string;
    region: string;
    chosen: (id: number) => void; // 0 = cleared
    dataField?: string;
    invalid?: boolean;
  }) => {
    const pendingOn = o.value > 0 && sources.some((s) => s.id === o.value && !s.live_id);
    const flip = () => {
      if (pendingOn) o.chosen(0);
      else addPendingSource("Pending", "معلّق", o.region).then((r) => r && o.chosen(r.id));
    };
    return (
      <div className="src-field">
        <SearchSelect
          dataField={o.dataField}
          value={o.value}
          label={o.label}
          placeholder={text(language, "— Pick a source —", "— اختر مصدراً —")}
          language={language}
          search={searchSources}
          onPick={(item) => o.chosen(item.id)}
          invalid={o.invalid}
          // typing a name that isn't listed offers to add it as a pending source
          onNew={(q) => { addPendingSource(q, q, o.region).then((r) => r && o.chosen(r.id)); }}
          newText={(q) => ({
            primary: text(language, `Add “${q}” as a pending source`, `إضافة «${q}» كمصدر معلّق`),
            secondary: text(language, "Not in the TenderJo list yet", "غير موجود في قائمة تندرجو بعد"),
          })}
        />
        <div className="pend-toggle">
          <button
            type="button"
            role="switch"
            aria-checked={pendingOn}
            aria-label={text(language, "Pending source", "مصدر معلّق")}
            className={`pend-switch${pendingOn ? " on" : ""}`}
            onClick={flip}
          >
            <i />
          </button>
          <strong>{text(language, "Pending", "معلّق")}</strong>
          <small>
            {text(
              language,
              "Turn on if the source isn't in the list. An admin will complete it later.",
              "فعّله إن لم يكن المصدر في القائمة. سيُكمله المسؤول لاحقاً.",
            )}
          </small>
        </div>
      </div>
    );
  };
  // The upload / URL tabs keep the picked source as a string id ("" = none).
  const sourcePicker = (dataField?: string) =>
    sourceField({
      dataField,
      value: Number(sourceId) || 0,
      label: sourceLabel(Number(sourceId) || 0),
      region: countryCode,
      chosen: (id) => setSourceId(id ? String(id) : ""),
      invalid: !sourceId,
    });

  const [selected, setSelected] = useState<Tender>(emptyTender);
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [sourceId, setSourceId] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [progress, setProgress] = useState(0);
  const [showUpload, setShowUpload] = useState(false);
  const [ingestMode, setIngestMode] = useState<"images" | "url" | "approved" | "scheduled" | "profile" | "usage" | "users">("images");
  const username = getUser();
  const role = getRole();
  const canWrite = hasRole(role, "editor"); // client-side UX only — server is the real gate on every write route
  const [avatarUrl, setAvatarUrl] = useState(() => getAvatar());
  const signOut = async () => {
    try {
      await fetch("/api/logout", { method: "POST" });
    } catch {
      /* ignore */
    }
    clearToken();
    location.reload();
  };
  const [tenderUrl, setTenderUrl] = useState("");
  const [urlBusy, setUrlBusy] = useState(false);
  const [urlError, setUrlError] = useState("");
  const [urlNotice, setUrlNotice] = useState(""); // e.g. "nothing new since <date>"
  const [sinceDate, setSinceDate] = useState(""); // only import tenders published on/after this
  const [untilDate, setUntilDate] = useState(""); // ...and on/before this
  const [queue, setQueue] = useState<QueueItem[]>([]); // bookmark-file batch
  // Raw text of the "Batch size" input — kept separate from the clamped number
  // below so the field can be freely cleared/retyped (a controlled <input
  // type="number"> that clamps on every keystroke fights backspace: deleting
  // the last digit makes the DOM value "", Number("") is 0, so a naive
  // `onChange` snaps it straight back to 1 before the user can type a new one).
  const [queueLimitText, setQueueLimitText] = useState("10");
  const queueLimit = Math.max(1, Math.min(MAX_QUEUE, parseInt(queueLimitText, 10) || 1)); // batch size: how many PENDING links "Run"/"Continue" processes per click
  const [queueRunning, setQueueRunning] = useState(false);
  const queueStopRef = useRef(false); // set by the Stop button; checked between links, not mid-fetch
  const [lastRun, setLastRun] = useState<{
    totalMs: number;
    entries: RunLogEntry[];
    savedCount: number;
    failed: number;
    noNew: number;
    stopped: boolean;
  } | null>(null);
  // Saved bookmarks: the queue persists per country, so uploading a bookmarks
  // file today and coming back tomorrow shows the same list, still clickable
  // — it's not just in-memory state that a reload throws away.
  const queueLoadedForRef = useRef<string | null>(null); // which country's queue is currently in `queue`
  useEffect(() => {
    queueLoadedForRef.current = null;
    fetch(`/api/bookmark-queue?country=${countryCode}`)
      .then((r) => r.json())
      .then((d: { items?: QueueItem[] }) => {
        setQueue(Array.isArray(d.items) ? d.items : []);
        queueLoadedForRef.current = countryCode;
      })
      .catch(() => { queueLoadedForRef.current = countryCode; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countryCode]);
  useEffect(() => {
    if (queueLoadedForRef.current !== countryCode) return; // don't clobber the saved queue before it's loaded
    const t = setTimeout(() => {
      fetch("/api/bookmark-queue", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ country: countryCode, items: queue }),
      }).catch(() => {});
    }, 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue]);

  const [uploadError, setUploadError] = useState("");
  const [fullScreenImage, setFullScreenImage] = useState<string | null>(null);
  const [rowOpen, setRowOpen] = useState(false); // the selected tender's row is expanded inline
  const [previewTender, setPreviewTender] = useState<Tender | null>(null); // image/PDF preview overlay
  const [showFilter, setShowFilter] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("All");
  // Date filters (YYYY-MM-DD from <input type="date">; "" = open-ended)
  const [pubFrom, setPubFrom] = useState("");
  const [pubTo, setPubTo] = useState("");
  const [addedFrom, setAddedFrom] = useState("");
  const [addedTo, setAddedTo] = useState("");
  const [uploadedImagePreviews, setUploadedImagePreviews] = useState<string[]>([]);
  const [editingTenderId, setEditingTenderId] = useState<number | null>(null);
  const [extractionSummary, setExtractionSummary] = useState<
    {
      tenders: number;
      images: number;
      failed: number;
      firstId: number;
      via?: "image" | "url" | "batch";
      duplicates?: number; // already-in-DB tenders skipped this run
      message?: string; // e.g. "3 new · skipped 5 older…"
      sourceUrl?: string; // the URL just imported — offer to add it to the watchlist
    } | null
  >(null);
  const [watchAdd, setWatchAdd] = useState<"" | "adding" | "done" | "exists" | "err">("");
  // "Nothing new" outcome — a modal the user must dismiss so they don't just
  // hit Extract again.
  const [blockingNotice, setBlockingNotice] = useState<string | null>(null);
  const [tenderEdits, setTenderEdits] = useState<Record<number, Partial<Tender>>>({});
  const [publishWarn, setPublishWarn] = useState(false); // missing-fields confirm dialog open
  const [translating, setTranslating] = useState(false);
  const [focusFieldKey, setFocusFieldKey] = useState<string | null>(null); // jump target from the missing-fields dialog
  const [attachBusy, setAttachBusy] = useState(false);
  const [attachError, setAttachError] = useState("");
  const [attachDrag, setAttachDrag] = useState(false);
  const attachInputRef = useRef<HTMLInputElement>(null);
  const [viewActiveIndex, setViewActiveIndex] = useState(0); // which doc/image the modal viewer shows

  // Restore an unsaved draft the moment a tender enters edit mode (crash/refresh
  // recovery). Only when the modal is still on the same row.
  useEffect(() => {
    if (editingTenderId == null || selected.id !== editingTenderId) return;
    const draft = loadDraft(editingTenderId);
    if (draft && Object.keys(draft).length) {
      setTenderEdits((prev) => ({ ...prev, [editingTenderId]: { ...prev[editingTenderId], ...draft } }));
      setSelected((prev) => ({ ...prev, ...draft }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingTenderId]);

  // Mirror in-progress edits to localStorage as they happen.
  useEffect(() => {
    if (editingTenderId == null) return;
    const edits = tenderEdits[editingTenderId];
    if (edits && Object.keys(edits).length) saveDraft(editingTenderId, edits);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingTenderId, tenderEdits]);

  // "Go back & edit" / clicking a missing field jumps straight to that input.
  useEffect(() => {
    if (!focusFieldKey || editingTenderId == null) return;
    const el = document.querySelector<HTMLElement>(`[data-field="${focusFieldKey}"]`);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.focus();
    setFocusFieldKey(null);
  }, [focusFieldKey, editingTenderId]);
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
  // A tender extracted from a portal link carries its source URL; anything else
  // came in through the image/document uploader.
  const tenderKind = (t: Tender): "images" | "url" => (t.sourceUrl?.trim() ? "url" : "images");
  const filtered = useMemo(
    () =>
      tenders
        .filter(
          (tender) =>
            tender.country === countryCode &&
            // Approved is a unified view across both ingest methods; Images/URL
            // each only show what THEY brought in, still under review.
            (ingestMode === "approved" || tenderKind(tender) === ingestMode) &&
            // The filter lists the 28 top-level categories; a tender matches when any
            // of its (sub)categories sits under the chosen one.
            (categoryFilter === "All" ||
              tender.categoryIds.some((c) => String(getParentId(c)) === categoryFilter)) &&
            inRange(toISODate(tender.publishDate), pubFrom, pubTo) &&
            inRange(toISODate(tender.uploadedAt), addedFrom, addedTo) &&
            `${tender.tndrNameEn} ${tender.tndrNameAr} ${tender.entityName} ${tender.tenderNumber} ${tender.id}`
              .toLowerCase()
              .includes(query.toLowerCase()),
        )
        .sort((a, b) => a.id - b.id),
    [categoryFilter, countryCode, ingestMode, query, tenders, pubFrom, pubTo, addedFrom, addedTo],
  );
  const reviewTenders = useMemo(
    () => filtered.filter((t) => t.reviewState !== "Approved"),
    [filtered],
  );
  const approvedTenders = useMemo(
    () => filtered.filter((t) => t.reviewState === "Approved"),
    [filtered],
  );
  const tabTenders = ingestMode === "approved" ? approvedTenders : reviewTenders;

  // Admin-only: pick specific tenders (checkboxes + "select all") and delete
  // just those — replaces the old all-or-nothing database wipe.
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [deletingSelected, setDeletingSelected] = useState(false);
  useEffect(() => { setSelectedIds(new Set()); }, [ingestMode, countryCode]); // stale picks would point at rows no longer on screen
  const toggleSelectOne = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const allSelected = tabTenders.length > 0 && tabTenders.every((t) => selectedIds.has(t.id));
  const toggleSelectAll = () => {
    setSelectedIds(allSelected ? new Set() : new Set(tabTenders.map((t) => t.id)));
  };
  const deleteSelected = async () => {
    if (!selectedIds.size) return;
    if (!confirm(text(language, `Delete ${selectedIds.size} selected tender(s)? This can't be undone.`, `حذف ${selectedIds.size} عطاء محدد؟ لا يمكن التراجع.`))) return;
    setDeletingSelected(true);
    try {
      const res = await fetch("/api/tenders/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: Array.from(selectedIds) }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSelectedIds(new Set());
      await refreshTenders();
    } catch (err) {
      console.error("Failed to delete selected tenders:", err);
      alert(text(language, "Failed to delete the selected tenders.", "فشل حذف العطاءات المحددة."));
    } finally {
      setDeletingSelected(false);
    }
  };
  // Nav badge — a stable country-wide count, unaffected by the category/search
  // filters (those only apply to whichever list is currently on screen).
  const approvedCount = useMemo(
    () => tenders.filter((t) => t.country === countryCode && t.reviewState === "Approved").length,
    [tenders, countryCode],
  );

  const sourceLabel = (id?: number | null) => {
    const s = sources.find((row) => row.id === id);
    return s ? (language === "ar" ? s.name_ar : s.name_en) : "";
  };

  const selectFiles = (nextFiles: File[]) => {
    // images, PDFs, .docx and .txt — the server accepts all of these
    const ok = nextFiles.filter(
      (f) =>
        /^(image\/(jpeg|png|webp|gif)|application\/pdf|text\/plain)$/.test(f.type) ||
        /\.(png|jpe?g|webp|gif|pdf|docx|txt)$/i.test(f.name),
    );
    setFiles(ok);
    // only images get a thumbnail; PDFs/docs keep an empty slot so indexes line up
    Promise.all(
      ok.map((file) =>
        file.type.startsWith("image/")
          ? new Promise<string>((resolve) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result));
              reader.readAsDataURL(file);
            })
          : Promise.resolve(""),
      ),
    ).then(setUploadedImagePreviews);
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

      // Save every extracted row in one bulk transaction.
      const previewByAttachment = new Map<string, string | undefined>();
      let serverDupes = 0;
      const { results } = await bulkSave(completeExtracted);
      completeExtracted.forEach((t, i) => {
        if (t.attachment) previewByAttachment.set(t.attachment, t.imageUrl);
        const r = results[i];
        if (r?.duplicate) serverDupes++;
        else if (r?.id) t.id = Number(r.id);
      });
      setProgress(90);

      // Re-read from the DB for canonical ordering + joined entity/source names,
      // then re-attach the local base64 previews for a crisp modal image.
      const fresh = (await (await fetch(tendersUrl)).json()) as Tender[];
      const merged = fresh.map((r) =>
        completeTender({
          ...r,
          imageUrl:
            previewByAttachment.get(r.attachment || "") || r.imageUrl || r.attachment,
        }),
      );
      setTenders(merged);

      const firstId = completeExtracted.find((t) => t.id)?.id ?? 0;
      const focus = merged.find((r) => r.id === firstId) ?? merged[merged.length - 1];
      if (focus) {
        setSelected(focus);
        setEditingTenderId(focus.id);
      }
      setProgress(100);
      // Show the extraction summary; the user presses OK to continue.
      setShowUpload(false);
      setFiles([]);
      setUploadedImagePreviews([]);
      setExtractionSummary({
        tenders: completeExtracted.length - serverDupes,
        images: files.length,
        failed: failedImages.length,
        firstId,
        via: "image",
        duplicates: serverDupes || undefined,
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
  // Extract one portal URL. Never throws — returns tenders, a skip reason, or an
  // error string, so a batch can keep going.
  const extractOneUrl = async (
    url: string,
    runId?: string, // groups every link of one batch into a single server-side log file
  ): Promise<{ tenders: Partial<Tender>[]; skipped?: string; error?: string; note?: string }> => {
    try {
      const res = await fetch("/api/extract-tender-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, country: countryCode, sourceId, sinceDate: sinceDate || undefined, untilDate: untilDate || undefined, runId }),
      });
      const data = (await res.json().catch(() => null)) as {
        tenders?: Partial<Tender>[];
        errors?: { url: string; error: string }[];
        error?: string;
        skipped?: boolean;
        unchanged?: boolean; // page is byte-identical to the last successful check — see lib/url-state.mjs
        message?: string;
        note?: string;
      } | null;
      if (data?.skipped || data?.unchanged)
        return { tenders: [], skipped: data.message || "nothing new" };
      if (!res.ok || !data?.tenders?.length)
        return {
          tenders: [],
          error: data?.error || data?.errors?.map((e) => e.error).join("; ") || `HTTP ${res.status}`,
        };
      return { tenders: data.tenders, note: data.note };
    } catch (err) {
      return { tenders: [], error: err instanceof Error ? err.message : "network error" };
    }
  };

  // Save extracted rows in one bulk transaction. Returns the completed rows
  // (with DB ids). No dedupe against what's already on file — every tender
  // found gets saved as its own row, duplicates included; clean-up is manual.
  const saveExtracted = async (raw: Partial<Tender>[]) => {
    const rows = raw.map((t) =>
      completeTender({
        ...t,
        country: t.country || countryCode,
        sourceId: Number(sourceId) || 0,
        entityName: t.entityName || (t as { entity?: string }).entity || "",
      }),
    );
    const { results } = await bulkSave(rows);
    rows.forEach((t, i) => { if (results[i]?.id) t.id = Number(results[i].id); });
    return { rows };
  };

  // POST tenders to the bulk endpoint, chunked to the server's per-call cap.
  // Throws on a non-2xx. Results come back in input order.
  const bulkSave = async (rows: Tender[]) => {
    const CHUNK = 500;
    const results: { id?: number; duplicate?: boolean }[] = [];
    for (let i = 0; i < rows.length; i += CHUNK) {
      const res = await fetch("/api/tenders/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenders: rows.slice(i, i + CHUNK) }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        results?: { id?: number; duplicate?: boolean }[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || `Bulk save failed (HTTP ${res.status})`);
      results.push(...(Array.isArray(data.results) ? data.results : []));
    }
    return { results };
  };

  const importFromUrl = async () => {
    if (!tenderUrl.trim() || !sourceId) return;
    const importedUrl = tenderUrl.trim();
    setUrlBusy(true);
    setUrlError("");
    setUrlNotice("");
    try {
      const out = await extractOneUrl(importedUrl);
      if (out.skipped) {
        setBlockingNotice(out.skipped);
        return;
      }
      if (out.error) throw new Error(out.error);
      const { rows } = await saveExtracted(out.tenders);
      const freshList = (await (await fetch(tendersUrl)).json()) as Tender[];
      setTenders(freshList.map(completeTender));
      setTenderUrl("");
      setWatchAdd("");
      setExtractionSummary({
        tenders: rows.length,
        images: 0,
        failed: 0,
        firstId: rows[0]?.id ?? 0,
        via: "url",
        duplicates: 0,
        message: out.note,
        sourceUrl: importedUrl,
      });
    } catch (err) {
      setUrlError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      setUrlBusy(false);
    }
  };

  // Parse an exported browser bookmarks file into a link queue. Appends onto
  // whatever's already queued (dedup'd) instead of replacing it, so a second
  // file — or the same file re-exported with a few more bookmarks — can be
  // dropped in while a batch is already running.
  const [linkText, setLinkText] = useState("");
  const [recentFiles, setRecentFiles] = useState<{ id: number; name: string; createdAt: string; links: string[] }[]>([]);
  const refreshRecentFiles = () =>
    fetch("/api/bookmark-files")
      .then((r) => r.json())
      .then((d: { files?: typeof recentFiles }) => setRecentFiles(Array.isArray(d.files) ? d.files : []))
      .catch(() => {});
  useEffect(() => { refreshRecentFiles(); }, []);

  const loadBookmarks = async (file: File) => {
    setUrlError("");
    setUrlNotice("");
    const doc = new DOMParser().parseFromString(await file.text(), "text/html");
    const found = Array.from(
      new Set(
        Array.from(doc.querySelectorAll("a[href]"))
          .map((a) => a.getAttribute("href") || "")
          .filter((h) => /^https?:\/\//i.test(h)),
      ),
    );
    if (!found.length) {
      setUrlError(text(language, "No web links found in that file.", "لم يتم العثور على روابط في هذا الملف."));
      return;
    }
    // Remember it (shared, last 10) so anyone can pick it again from "Recent files".
    if (canWrite) {
      fetch("/api/bookmark-files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: file.name, links: found }),
      }).then(refreshRecentFiles).catch(() => {});
    }
    addLinksToQueue(found);
  };

  // Append links to the queue (dedupe'd, capped). Used by the bookmarks file,
  // the "Recent files" picker, the paste box and the single-link "Add to list".
  const addLinksToQueue = (found: string[]) => {
    setUrlError("");
    setUrlNotice("");
    if (!found.length) {
      setUrlError(text(language, "No web links found.", "لم يتم العثور على روابط."));
      return;
    }
    const existing = new Set(queue.map((it) => it.url));
    const roomLeft = Math.max(0, MAX_QUEUE - queue.length);
    let added = found.filter((u) => !existing.has(u));
    const truncated = added.length > roomLeft;
    added = added.slice(0, roomLeft);
    if (!added.length) {
      setUrlNotice(
        truncated
          ? text(language, `Queue is already at the ${MAX_QUEUE}-link cap.`, `القائمة وصلت إلى الحد الأقصى ${MAX_QUEUE} رابط.`)
          : text(language, "Those links are already in the queue.", "هذه الروابط موجودة بالفعل في القائمة."),
      );
      return;
    }
    setQueue((q) => [...q, ...added.map((url) => ({ url, status: "pending" as const, found: 0 }))]);
    // queueLimit is a batch size (how many per click), not tied to queue length,
    // so newly added links just join the pending pool — they're picked up by
    // this run's next batch if it's still going, or by the next "Continue".
    if (truncated) {
      setUrlNotice(
        text(language, `Added ${added.length} — the rest would exceed the ${MAX_QUEUE}-link cap.`, `أُضيف ${added.length} — البقية تتجاوز الحد الأقصى ${MAX_QUEUE} رابط.`),
      );
    }
    // Look up which of these were already checked before (any earlier run —
    // this session or not), so the list shows it and "Start from here" has
    // something to go on. Best-effort: a failed lookup just leaves items
    // showing as never-checked, nothing breaks.
    fetch("/api/url-state/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ urls: added }),
    })
      .then((r) => r.json())
      .then((states: Record<string, { lastSeenAt?: string; lastStatus?: string }>) => {
        if (!states || !Object.keys(states).length) return;
        setQueue((q) =>
          q.map((it) => (states[it.url] ? { ...it, lastSeenAt: states[it.url].lastSeenAt, lastStatus: states[it.url].lastStatus } : it)),
        );
      })
      .catch(() => {});
  };

  // Mark every PENDING link before this one as manually skipped, so the next
  // Run/Continue starts exactly here instead of at the top of the list.
  const startFromHere = (idx: number) => {
    setQueue((q) =>
      q.map((it, i) =>
        i < idx && it.status === "pending"
          ? { ...it, status: "skipped", found: 0, note: text(language, "Skipped — you chose to start from a later link", "تم التخطي — اخترت البدء من رابط لاحق") }
          : it,
      ),
    );
  };

  // Work through up to `queueLimit` PENDING links (not a fixed index range —
  // "Continue" re-runs this on whatever's still pending, so it never re-does
  // links that already finished). Each link is saved to the DB as soon as it's
  // extracted, not batched up for one save at the very end — so Stop, a crash,
  // or a reload can lose at most the ONE link that was mid-flight, never the
  // links already done in this run.
  // `q`/`only` let "Re-run failed" run an updated snapshot of just those links;
  // a plain run takes the next batch of ticked PENDING links.
  const runQueue = async (q: QueueItem[] = queue, only?: number[]) => {
    if (!sourceId || queueRunning) return;
    const pending = q.map((it, i) => (it.status === "pending" && it.selected !== false ? i : -1)).filter((i) => i >= 0);
    const batch = only ?? pending.slice(0, Math.max(1, queueLimit));
    if (!batch.length) return;

    setQueueRunning(true);
    queueStopRef.current = false;
    setUrlError("");
    setUrlNotice("");
    const runStartedAt = Date.now();
    const runId = `${countryCode}-${new Date(runStartedAt).toISOString().replace(/[:.]/g, "-")}`;
    let savedCount = 0;
    let failed = 0;
    let noNew = 0;
    let firstSavedId = 0;
    let stopped = false;
    const logEntries: RunLogEntry[] = [];

    for (const idx of batch) {
      if (queueStopRef.current) { stopped = true; break; }
      const item = q[idx];
      const itemStart = Date.now();
      setQueue((q) => q.map((it, j) => (j === idx ? { ...it, status: "running" } : it)));
      const out = await extractOneUrl(item.url, runId);
      const durationMs = Date.now() - itemStart;
      let next: QueueItem;
      let tendersSaved = 0;
      // No dedupe against what's already on file — every tender this link
      // yields gets saved as its own row.
      if (out.skipped) {
        noNew++;
        next = { ...item, status: "skipped", found: 0, note: out.skipped, durationMs };
      } else if (out.error) {
        failed++;
        next = { ...item, status: "failed", found: 0, note: out.error, durationMs };
      } else if (out.tenders.length) {
        const { rows } = await saveExtracted(out.tenders);
        savedCount += rows.length;
        tendersSaved = rows.length;
        if (!firstSavedId && rows[0]?.id) firstSavedId = rows[0].id;
        next = { ...item, status: "done", found: out.tenders.length, durationMs, note: out.note };
      } else {
        next = { ...item, status: "done", found: 0, durationMs };
      }
      setQueue((q) => q.map((it, j) => (j === idx ? next : it)));
      logEntries.push({
        url: item.url,
        status: next.status,
        reason: next.note || "",
        tendersFound: next.found,
        tendersSaved,
        durationMs,
      });
    }
    setQueueRunning(false);
    const totalMs = Date.now() - runStartedAt;
    setLastRun({ totalMs, entries: logEntries, savedCount, failed, noNew, stopped });
    // Keep a server-side copy of the per-link summary next to the text log (Profile -> Run logs).
    fetch("/api/run-logs/summary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        runId,
        summary: {
          generatedAt: new Date().toISOString(),
          country: countryCode,
          dateFilter: { since: sinceDate || null, until: untilDate || null },
          totalDurationSec: +(totalMs / 1000).toFixed(1),
          tendersSaved: savedCount, failed, skippedNoNew: noNew, stoppedEarly: stopped,
          links: logEntries.map((e) => ({ ...e, durationSec: +(e.durationMs / 1000).toFixed(1) })),
        },
      }),
    }).catch(() => {});

    if (stopped) {
      setUrlNotice(
        savedCount
          ? text(language, `Stopped — ${savedCount} new tender(s) already saved before you stopped it.`, `تم الإيقاف — تم حفظ ${savedCount} عطاء جديد قبل الإيقاف.`)
          : text(language, "Stopped.", "تم الإيقاف."),
      );
    }

    if (!savedCount) {
      if (!stopped) {
        setBlockingNotice(
          text(
            language,
            `Batch finished — no new tenders. ${noNew} link(s) had nothing new, ${failed} failed.`,
            `انتهت الدفعة — لا عطاءات جديدة. ${noNew} رابط بلا جديد، ${failed} فشل.`,
          ),
        );
      }
      return;
    }

    const fresh = (await (await fetch(tendersUrl)).json()) as Tender[];
    setTenders(fresh.map(completeTender));
    setExtractionSummary({
      tenders: savedCount,
      images: 0,
      failed,
      firstId: firstSavedId,
      via: "batch",
      duplicates: 0,
    });
  };

  // Full detail of the most recently finished batch — feeds the "Download log"
  // button. Kept in memory only; nothing is written to disk automatically.
  const downloadRunLog = () => {
    if (!lastRun) return;
    const payload = {
      generatedAt: new Date().toISOString(),
      country: countryCode,
      totalDurationSec: +(lastRun.totalMs / 1000).toFixed(1),
      linksProcessed: lastRun.entries.length,
      tendersSaved: lastRun.savedCount,
      failed: lastRun.failed,
      skippedNoNew: lastRun.noNew,
      stoppedEarly: lastRun.stopped,
      links: lastRun.entries.map((e) => ({ ...e, durationSec: +(e.durationMs / 1000).toFixed(1) })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `batch-log-${countryCode}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  };
  const stopQueue = () => { queueStopRef.current = true; };

  // Put the ticked failed links back to pending (keeping their last error until the
  // new result replaces it) and run just those.
  const rerunFailed = () => {
    const idx = queue.map((it, i) => (it.status === "failed" && it.selected !== false ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) return;
    const next = queue.map((it, i) => (idx.includes(i) ? { ...it, status: "pending" as const } : it));
    setQueue(next);
    runQueue(next, idx);
  };
  const setQueueSelection = (pick: (it: QueueItem) => boolean) =>
    setQueue((q) => q.map((it) => ({ ...it, selected: pick(it) })));
  const removeSelectedLinks = () => setQueue((q) => q.filter((it) => it.status === "running" || it.selected === false));
  const [errTip, setErrTip] = useState<{ text: string; x: number; y: number } | null>(null);

  // This queue runs in the browser tab, not on the server — a reload or closed
  // tab genuinely stops it (unlike the scheduled scraper, which runs server-
  // side). Per-item saving above means you lose at most the one link that was
  // mid-flight, not the whole batch, but warn before it happens regardless.
  useEffect(() => {
    if (!queueRunning) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [queueRunning]);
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
      tender.categoryIds.join("|"),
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
    // Quote every cell; also neutralise spreadsheet formula injection — a scraped
    // value starting with = + - @ would execute when the CSV is opened in Excel.
    const cell = (value: unknown) => {
      let s = String(value ?? "");
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const csv = [headers, ...rows].map((row) => row.map(cell).join(",")).join("\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }),
    );
    link.download = `${activeCountry.name.toLowerCase().replace(/\s+/g, "-")}-tenders.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  // Set several fields at once (a picker that changes id + name + match state together).
  const patchTender = (id: number, patch: Partial<Tender>) => {
    setTenderEdits((prev) => ({ ...prev, [id]: { ...(prev[id] || {}), ...patch } }));
    setSelected((cur) => ({ ...cur, ...patch }));
  };

  const updateTender = (id: number, field: string, value: string | string[]) => {
    const numericFields = ["categoryId", "entityId", "sourceId", "adTypeId", "confidence"];
    const nextValue = Array.isArray(value)
      ? value
      : numericFields.includes(field)
        ? Number(value) || 0
        : value;
    const patch: Record<string, unknown> = { [field]: nextValue };
    if (field === "sourceId") patch.sourceName = sourceLabel(nextValue as number);
    if (field === "adTypeId")
      patch.noticeType = adTypes.find((a) => a.id === nextValue)?.name_ar ?? "";
    patchTender(id, patch as Partial<Tender>);
  };

  // The category picker owns the whole list; categoryId mirrors its first entry.
  const setCategoryIds = (id: number, ids: number[]) =>
    patchTender(id, { categoryIds: ids, categoryId: ids[0] || 0 });

  const saveTenderEdits = async (id: number) => {
    // Guard against a stale call: only save when the modal is still on this row.
    if (selected.id !== id) {
      setEditingTenderId(null);
      return;
    }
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
      if (res.ok) clearDraft(id); // only drop the local safety-net once the DB confirms it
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
      const res = await fetch("/api/tenders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(updatedTender),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Save failed (HTTP ${res.status})`);
      }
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
        setRowOpen(false);
        setEditingTenderId(null);
        setIngestMode("approved");
      }
    } catch (err) {
      console.error("Approval failed:", err);
      const detail = err instanceof Error ? err.message : "unknown error";
      alert(
        `${text(language, "Could not publish this tender", "تعذر نشر هذا العطاء")}: ${detail}`,
      );
    }
  };

  // Fields the downstream ML feed needs. "N/A" (set via a waive button) counts
  // as filled on purpose. Returns the still-empty ones.
  const missingFieldsFor = (t: Tender) => REQUIRED_FIELDS.filter((f) => fieldIsEmpty(t, f.key));

  // Fill empty Arabic fields by translating their English counterparts.
  const translateToArabic = async () => {
    const jobs: [keyof Tender, string][] = [];
    if (!selected.tndrNameAr?.trim() && selected.tndrNameEn?.trim())
      jobs.push(["tndrNameAr", selected.tndrNameEn]);
    if (!selected.descriptionAr?.trim() && selected.descriptionEn?.trim())
      jobs.push(["descriptionAr", selected.descriptionEn]);
    if (!jobs.length) return;
    setTranslating(true);
    try {
      for (const [field, src] of jobs) {
        const res = await fetch("/api/translate", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: src, to: "ar" }),
        });
        const body = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
        if (!res.ok || !body.text) throw new Error(body.error || `HTTP ${res.status}`);
        updateTender(selected.id, field as string, body.text);
      }
    } catch (err) {
      alert(
        `${text(language, "Translation failed", "فشلت الترجمة")}: ${
          err instanceof Error ? err.message : "unknown error"
        }`,
      );
    } finally {
      setTranslating(false);
    }
  };

  // Upload one or more supplementary attachments (PDF/PNG/JPG) for the tender
  // currently open in the review modal, appending each URL to attachmentUrls.
  const uploadAttachments = async (fileList: FileList | File[]) => {
    const list = Array.from(fileList).filter(
      (f) => /^image\/(jpeg|png|webp|gif)$/.test(f.type) || f.type === "application/pdf",
    );
    if (!list.length) {
      setAttachError(text(language, "Use an image (JPG/PNG/WEBP) or PDF", "استخدم صورة (JPG/PNG/WEBP) أو PDF"));
      return;
    }
    setAttachBusy(true);
    setAttachError("");
    try {
      const urls: string[] = [];
      for (const file of list) {
        const body = new FormData();
        body.append("file", file);
        body.append("country", selected.country || countryCode);
        const res = await fetch("/api/upload-attachment", { method: "POST", body });
        const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
        if (!res.ok || !data.url) throw new Error(data.error || `HTTP ${res.status}`);
        urls.push(data.url);
      }
      updateTender(selected.id, "attachmentUrls", [...(selected.attachmentUrls ?? []), ...urls]);
    } catch (err) {
      setAttachError(err instanceof Error ? err.message : text(language, "Upload failed", "فشل الرفع"));
    } finally {
      setAttachBusy(false);
    }
  };
  const removeAttachment = (url: string) => {
    updateTender(selected.id, "attachmentUrls", (selected.attachmentUrls ?? []).filter((u) => u !== url));
  };

  // Keyboard-first review: Esc closes the detail modal, Ctrl/Cmd+Enter publishes.
  // Drafts are autosaved (see the effects above), so Esc mid-edit loses nothing.
  useEffect(() => {
    if (!rowOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (fullScreenImage) { setFullScreenImage(null); return; }
        if (previewTender) { setPreviewTender(null); return; }
        if (publishWarn) { setPublishWarn(false); return; }
        setRowOpen(false);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        const missing = missingFieldsFor(selected);
        if (missing.length) setPublishWarn(true);
        else approveTender();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "u") {
        e.preventDefault();
        attachInputRef.current?.click();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowOpen, publishWarn, selected, previewTender, fullScreenImage]);

  // Bring a freshly expanded row into view.
  useEffect(() => {
    if (rowOpen) document.getElementById(`tender-row-${selected.id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [rowOpen, selected.id]);

  type ViewKind = "image" | "pdf" | "other";
  // Everything viewable for a tender: the source image first, then attachments / spec documents.
  const buildViewItems = (t: Tender) => {
    const imgSrc = isImageSrc(t.imageUrl) ? t.imageUrl! : "";
    const docLinks = Array.from(
      new Set(
        [
          ...(t.attachmentUrls ?? []),
          t.attachment,
          isImageSrc(t.imageUrl) ? undefined : t.imageUrl,
        ].filter((u): u is string => !!u && u !== imgSrc),
      ),
    );
    const items: { url: string; kind: ViewKind; label: string }[] = [];
    if (imgSrc) items.push({ url: imgSrc, kind: "image", label: text(language, "Source image", "الصورة المصدر") });
    docLinks.forEach((u, i) => {
      items.push({
        url: u,
        kind: /\.pdf(\?|#|$)/i.test(u) ? "pdf" : "other",
        label: u.startsWith("/data/")
          ? u.split("/").pop() || text(language, "Attached file", "ملف مرفق")
          : `${text(language, "Spec document", "وثيقة المواصفات")}${docLinks.length > 1 ? " " + (i + 1) : ""}`,
      });
    });
    return items;
  };
  const openPreview = (t: Tender, url?: string) => {
    const items = buildViewItems(t);
    if (!items.length && !t.sourceUrl) return;
    setPreviewTender(t);
    setViewActiveIndex(Math.max(0, url ? items.findIndex((x) => x.url === url) : 0));
  };
  const toggleRow = (tender: Tender) => {
    if (rowOpen && selected.id === tender.id) {
      setRowOpen(false);
      return;
    }
    setSelected(tender);
    if (canWrite) setEditingTenderId(tender.id); // viewers get the read-only Field view instead
    setRowOpen(true);
  };

  // The expanded editor shown inline under the clicked tender row. Always edits `selected`.
  const renderExpanded = () => {
    const editing = editingTenderId === selected.id;
    const viewItems = buildViewItems(selected);
    return (
      <div className="tender-expand" onClick={(e) => e.stopPropagation()}>
        <div className={`tx-cols${editing ? "" : " tx-cols--view"}`}>
          {editing ? (
            <>
              <div className="tx-col">
                <div className="modal-fields">
                    <div className={`edit-field edit-field-wide${!selected.tndrNameEn?.trim() && !selected.tndrNameAr?.trim() ? " edit-field-warn" : ""}`}>
                      <label>
                        {text(language, "Tender name (English)", "اسم العطاء (إنجليزي)")}
                        {!selected.tndrNameEn?.trim() && !selected.tndrNameAr?.trim() && (
                          <>
                            <span className="field-warn-badge"><AlertCircle size={11} /> {text(language, "Required", "مطلوب")}</span>
                            <button type="button" className="field-waive" onClick={() => updateTender(selected.id, "tndrNameEn", "N/A")}>
                              {text(language, "Mark N/A", "غير مطلوب")}
                            </button>
                          </>
                        )}
                      </label>
                      <textarea className="edit-title" rows={2} data-field="tndrNameEn" value={selected.tndrNameEn} onChange={(e) => updateTender(selected.id, "tndrNameEn", e.target.value)} />
                    </div>
                    <div className="edit-field edit-field-wide" dir="rtl">
                      <label>اسم العطاء (عربي)</label>
                      <textarea className="edit-title" rows={2} data-field="tndrNameAr" value={selected.tndrNameAr} onChange={(e) => updateTender(selected.id, "tndrNameAr", e.target.value)} />
                    </div>
                    <div className={`edit-field${!selected.entityName?.trim() ? " edit-field-warn" : ""}`}>
                      <label>
                        {text(language, "Issuing entity", "الجهة المصدرة")}
                        {!selected.entityName?.trim() && (
                          <>
                            <span className="field-warn-badge"><AlertCircle size={11} /> {text(language, "Required", "مطلوب")}</span>
                            <button type="button" className="field-waive" onClick={() => updateTender(selected.id, "entityName", "N/A")}>
                              {text(language, "Mark N/A", "غير مطلوب")}
                            </button>
                          </>
                        )}
                      </label>
                      <SearchSelect
                        dataField="entityName"
                        value={selected.entityId}
                        label={selected.entityName}
                        initialQuery={selected.entityId ? "" : selected.entityName === "N/A" ? "" : selected.entityName}
                        placeholder={text(language, "Search the publisher list…", "ابحث في قائمة الجهات…")}
                        language={language}
                        search={searchEntities(selected.country)}
                        onPick={(it) => {
                          const r = it.data as EntityRow;
                          patchTender(selected.id, {
                            entityId: r.id,
                            entityName: r.name_ar || r.name_en,
                            entityLiveId: r.live_id || 0,
                          });
                        }}
                        onNew={(q) => patchTender(selected.id, { entityId: 0, entityName: q, entityLiveId: 0 })}
                      />
                      {selected.entityName?.trim() && selected.entityName !== "N/A" && (
                        <div className={`ss-status ${selected.entityId && selected.entityLiveId ? "ss-status--ok" : "ss-status--new"}`}>
                          {selected.entityId && selected.entityLiveId ? (
                            <><CheckCircle2 size={12} /> {text(language, `Matched to TenderJo publisher #${selected.entityLiveId}`, `مطابقة لجهة تندرجو رقم ${selected.entityLiveId}`)}</>
                          ) : (
                            <><AlertCircle size={12} /> {text(language, "Not matched to the TenderJo list — pick one above, or it is saved as pending", "غير مطابقة لقائمة تندرجو — اختر جهة من الأعلى وإلا ستُحفظ كمعلّقة")}</>
                          )}
                        </div>
                      )}
                    </div>
                    <div className={`edit-field${!selected.adTypeId ? " edit-field-warn" : ""}`}>
                      <label>
                        {text(language, "Notice type", "نوع العطاء")}
                        {!selected.adTypeId && <span className="field-warn-badge"><AlertCircle size={11} /> {text(language, "Required", "مطلوب")}</span>}
                      </label>
                      <select data-field="adTypeId" value={selected.adTypeId ? String(selected.adTypeId) : "0"} onChange={(e) => updateTender(selected.id, "adTypeId", e.target.value)}>
                        <option value="0">{text(language, "— Pick a notice type —", "— اختر نوع العطاء —")}</option>
                        {adTypes.map((n) => (
                          <option key={n.id} value={String(n.id)}>
                            {language === "ar" ? `${n.name_ar} — ${n.name_en}` : `${n.name_en} — ${n.name_ar}`}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="edit-field">
                      <label>{text(language, "Tender number", "رقم العطاء")}</label>
                      <input data-field="tenderNumber" type="text" value={selected.tenderNumber} onChange={(e) => updateTender(selected.id, "tenderNumber", e.target.value)} />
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
                    <div className={`edit-field edit-field-wide${!selected.sourceId ? " edit-field-warn" : ""}`}>
                      <label>
                        {text(language, "Source", "المصدر")}
                        {!selected.sourceId && <span className="field-warn-badge"><AlertCircle size={11} /> {text(language, "Required", "مطلوب")}</span>}
                      </label>
                      {sourceField({
                        dataField: "sourceId",
                        value: selected.sourceId,
                        label: selected.sourceName || sourceLabel(selected.sourceId),
                        region: selected.country || countryCode,
                        chosen: (id) => updateTender(selected.id, "sourceId", String(id)),
                      })}
                    </div>
                    <div className="edit-field edit-field-wide"><label>{text(language, "Qualifications", "المؤهلات المطلوبة")}</label><textarea value={selected.qualifications ?? ""} onChange={(e) => updateTender(selected.id, "qualifications", e.target.value)} /></div>
                    <div className="edit-field edit-field-wide"><label>{text(language, "Description (English)", "الوصف (إنجليزي)")}</label><textarea data-field="descriptionEn" value={selected.descriptionEn ?? ""} onChange={(e) => updateTender(selected.id, "descriptionEn", e.target.value)} /></div>
                    <div className="edit-field edit-field-wide" dir="rtl"><label>الوصف (عربي)</label><textarea data-field="descriptionAr" value={selected.descriptionAr ?? ""} onChange={(e) => updateTender(selected.id, "descriptionAr", e.target.value)} /></div>
                </div>
              </div>
              <div className="tx-col">
                <div className="modal-fields">
                    <div className={`edit-field edit-field-wide${!selected.categoryIds.length ? " edit-field-warn" : ""}`}>
                      <label>
                        {text(language, "Categories (1–10, first = primary)", "الفئات (١–١٠، الأولى = الأساسية)")}
                        {!selected.categoryIds.length && <span className="field-warn-badge"><AlertCircle size={11} /> {text(language, "Required", "مطلوب")}</span>}
                      </label>
                      <div data-field="categoryIds" tabIndex={-1}>
                        <CategoryMultiSelect
                          ids={selected.categoryIds}
                          onChange={(ids) => setCategoryIds(selected.id, ids)}
                          language={language}
                        />
                      </div>
                    </div>
                    <div className="edit-field"><label>{text(language, "Publish date", "تاريخ النشر")}</label><input type="text" value={selected.publishDate} onChange={(e) => updateTender(selected.id, "publishDate", e.target.value)} /></div>
                    <div className="edit-field"><label>{text(language, "Deadline", "الموعد النهائي")}</label><input data-field="deadline" type="text" value={selected.deadline} onChange={(e) => updateTender(selected.id, "deadline", e.target.value)} /></div>
                    <div className="edit-field"><label>{text(language, "Tender price", "سعر العطاء")}</label><input data-field="tenderPrice" type="text" value={selected.tenderPrice} onChange={(e) => updateTender(selected.id, "tenderPrice", e.target.value)} /></div>
                    <div className="edit-field"><label>{text(language, "Bid bond", "كفالة العطاء")}</label><input type="text" value={selected.bidBond ?? ""} onChange={(e) => updateTender(selected.id, "bidBond", e.target.value)} /></div>
                    <div className="edit-field"><label>{text(language, "Submission location", "مكان التقديم")}</label><input type="text" value={selected.submissionLocation ?? ""} onChange={(e) => updateTender(selected.id, "submissionLocation", e.target.value)} /></div>
                    <div className="edit-field"><label>{text(language, "Country", "الدولة")}</label><input type="text" value={selected.country} onChange={(e) => updateTender(selected.id, "country", e.target.value)} /></div>
                    <div className="edit-field edit-field-wide">
                      <label>{text(language, "Notes", "ملاحظات")}</label>
                      <textarea
                        placeholder={text(language, "Internal notes — status, follow-ups, anything worth flagging for the next person reviewing this tender.", "ملاحظات داخلية — الحالة، المتابعات، أي شيء يستحق الإشارة إليه للمراجع التالي.")}
                        value={selected.notes ?? ""}
                        onChange={(e) => updateTender(selected.id, "notes", e.target.value)}
                      />
                    </div>
                </div>
              </div>
            </>
          ) : (
            <div className="tx-col">
              <div className="modal-fields">
                    <Field label="tender_id" value={selected.id ? `#${selected.id}` : "—"} />
                    <Field label="tender_number" value={selected.tenderNumber || "—"} />
                    <Field wide label="tndr_name_en" value={selected.tndrNameEn || "—"} />
                    <Field wide label="tndr_name_ar" value={selected.tndrNameAr || "—"} />
                    {(() => {
                      const entityMissing = !selected.entityName?.trim();
                      return (
                        <div className={`detail-wide${entityMissing ? " detail-field-missing" : ""}`}>
                          <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                            {columnLabel("issuing_entity")}
                            {entityMissing && (
                              <>
                                <span className="field-warn-badge" style={{ marginLeft: 6 }}><AlertCircle size={10} /> {text(language, "Missing", "مفقود")}</span>
                                <button type="button" className="field-waive" onClick={() => updateTender(selected.id, "entityName", "N/A")}>
                                  {text(language, "Mark N/A", "غير مطلوب")}
                                </button>
                              </>
                            )}
                          </span>
                          <strong style={{ color: entityMissing ? "#c0723a" : undefined }}>{entityMissing ? "—" : selected.entityName}</strong>
                        </div>
                      );
                    })()}
                    <Field label="tender_status" value={tenderStatusText(language, selected.tenderStatus)} />
                    <Field label="notice_type" value={noticeTypeText(language, selected.noticeType, selected.adTypeId)} />
                    <Field label="publish_date" value={selected.publishDate || "—"} />
                    <Field label="deadline" value={selected.deadline || "—"} />
                    <Field label="tender_price" value={selected.tenderPrice || "—"} />
                    <Field
                      wide
                      label="category_id"
                      value={
                        selected.categoryIds.length
                          ? selected.categoryIds.map((c) => `${c} · ${getCategoryLabel(c, language)}`).join("\n")
                          : "—"
                      }
                    />
                    <Field label="source" value={selected.sourceName || sourceLabel(selected.sourceId) || "—"} />
                    {selected.sourceUrl && (
                      <div className="detail-wide">
                        <span>{columnLabel("source_url")}</span>
                        <strong>
                          <a href={selected.sourceUrl} target="_blank" rel="noreferrer" className="field-link">
                            {selected.sourceUrl.replace(/^https?:\/\//, "")}
                          </a>
                        </strong>
                      </div>
                    )}
                    <Field label="country" value={selected.country || "—"} />
                    <Field label="review_state" value={reviewStateText(language, selected.reviewState)} />
                    <Field label="bid_bond" value={selected.bidBond || "—"} />
                    <Field wide label="qualifications" value={selected.qualifications || "—"} />
                    <Field wide label="submission_location" value={selected.submissionLocation || "—"} />
                    <Field wide label="description_en" value={selected.descriptionEn || "—"} />
                    <Field wide label="description_ar" value={selected.descriptionAr || "—"} />
                    <Field wide label="notes" value={selected.notes || "—"} />
                    <Field label="uploaded_at" value={formatUploadDate(selected.uploadedAt)} />
              </div>
            </div>
          )}
          <div className="tx-col tx-col--files">
              <div
                className={`attach-zone${attachDrag ? " attach-zone--over" : ""}`}
                onDragOver={canWrite ? (e) => { e.preventDefault(); setAttachDrag(true); } : undefined}
                onDragLeave={canWrite ? () => setAttachDrag(false) : undefined}
                onDrop={canWrite ? (e) => {
                  e.preventDefault();
                  setAttachDrag(false);
                  if (e.dataTransfer.files.length) uploadAttachments(e.dataTransfer.files);
                } : undefined}
              >
                <div className="attach-zone-head">
                  <Paperclip size={13} />
                  <span>{text(language, "Attachments", "المرفقات")}</span>
                  {canWrite && (
                    <button type="button" className="attach-add" onClick={() => attachInputRef.current?.click()} disabled={attachBusy}>
                      {attachBusy ? <Loader size={12} className="spin" /> : <FilePlus2 size={12} />}
                      {text(language, "Add file", "إضافة ملف")}
                    </button>
                  )}
                  <input
                    ref={attachInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,application/pdf"
                    multiple
                    hidden
                    onChange={(e) => { if (e.target.files?.length) uploadAttachments(e.target.files); e.target.value = ""; }}
                  />
                </div>
                {viewItems.length > 0 ? (
                  <ul className="attach-chips">
                    {viewItems.map((it) => (
                      <li key={it.url} className="attach-chip">
                        {it.kind === "image" ? <ImageIcon size={12} /> : <FileText size={12} />}
                        <a href={it.url} target="_blank" rel="noreferrer" dir="ltr" title={it.label}>{it.label}</a>
                        <button
                          type="button"
                          className="attach-eye"
                          onClick={() => openPreview(selected, it.url)}
                          title={text(language, "Preview", "معاينة")}
                        >
                          <Eye size={11} />
                        </button>
                        {canWrite && (selected.attachmentUrls ?? []).includes(it.url) && (
                          <button type="button" onClick={() => removeAttachment(it.url)} title={text(language, "Remove", "إزالة")}>
                            <X size={11} />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="attach-hint">
                    {canWrite
                      ? text(language, "Drop PDF/PNG/JPG files here, or press Ctrl+U", "أفلت ملفات PDF أو PNG أو JPG هنا، أو اضغط Ctrl+U")
                      : text(language, "No attachments.", "لا مرفقات.")}
                  </p>
                )}
                {attachError && <p className="attach-error">{attachError}</p>}
              </div>
              {selected.confidence > 0 && (
                <div className="confidence">
                  <span>AI Extraction Confidence</span>
                  <strong>{selected.confidence}%</strong>
                </div>
              )}
          </div>
        </div>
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
                {editingTenderId === selected.id &&
                  !selected.tndrNameAr?.trim() &&
                  selected.tndrNameEn?.trim() && (
                    <button
                      className="save-compact"
                      onClick={translateToArabic}
                      disabled={translating}
                      title={text(language, "Fill Arabic fields from the English text", "تعبئة الحقول العربية من النص الإنجليزي")}
                    >
                      <Globe2 size={14} />{" "}
                      {translating
                        ? text(language, "Translating…", "جارٍ الترجمة…")
                        : text(language, "Translate → عربي", "ترجمة ← عربي")}
                    </button>
                  )}
                {canWrite && (() => {
                  const missing = missingFieldsFor(selected);
                  const incomplete = missing.length > 0;
                  return (
                    <button
                      className={`publish-button${incomplete ? " publish-button--warn" : ""}`}
                      onClick={() => (incomplete ? setPublishWarn(true) : approveTender())}
                      title={
                        incomplete
                          ? `${text(language, "Some fields are still empty:", "بعض الحقول فارغة:")} ${missing
                              .map((f) => text(language, f.en, f.ar))
                              .join(", ")}`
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
    );
  };

  return (
    <div
      className={`app-shell ${files.length ? "has-upload" : ""}`}
      dir={language === "ar" ? "rtl" : "ltr"}
    >
      <header className="topbar">
        <div className="logo">
          <img
            className="logo-mark"
            src="/ti-mark.png"
            alt=""
            onError={(e) => { e.currentTarget.style.display = "none"; }}
          />
          <strong>{brandName}</strong>
          <span className="beta-badge" title={text(language, "Pre-launch build — expect rough edges", "نسخة ما قبل الإطلاق — قد تظهر بعض المشاكل")}>
            {text(language, "BETA", "تجريبي")} <span className="beta-version">v{pkg.version}</span>
          </span>
        </div>
        <nav className="topbar-nav">
          <button
            className={ingestMode === "images" ? "active" : ""}
            onClick={() => setIngestMode("images")}
          >
            <UploadCloud size={15} /> {text(language, "Images", "الصور")}
          </button>
          <button
            className={ingestMode === "url" ? "active" : ""}
            onClick={() => setIngestMode("url")}
          >
            <Globe2 size={15} /> {text(language, "URL", "رابط")}
          </button>
          <button
            className={ingestMode === "approved" ? "active" : ""}
            onClick={() => setIngestMode("approved")}
          >
            <CheckCircle2 size={15} /> {text(language, "Approved", "معتمد")}
            {approvedCount > 0 && <span className="nav-badge">{approvedCount}</span>}
          </button>
          {/* Scheduled tab hidden for now — backend/watchlists still run, just no nav entry. */}
        </nav>
        <div className="topbar-center">
          <CountryPicker
            selected={activeCountry}
            language={language}
            onLanguageChange={setLanguage}
            onSelect={(country) => setCountryCode(country.code)}
          />
          <ProfileMenu
            language={language}
            username={username}
            role={role}
            avatarUrl={avatarUrl}
            onOpenProfile={() => setIngestMode("profile")}
            onOpenUsage={() => setIngestMode("usage")}
            onOpenUsers={() => setIngestMode("users")}
            onSignOut={signOut}
          />
        </div>
      </header>

      <div className="page-layout">
        <main className="main-content">
          {ingestMode === "scheduled" ? (
            <Scheduled language={language} country={countryCode} />
          ) : ingestMode === "usage" ? (
            <Usage language={language} />
          ) : ingestMode === "users" ? (
            <Users language={language} />
          ) : ingestMode === "profile" ? (
            <Profile
              language={language}
              username={username}
              avatarUrl={avatarUrl}
              country={activeCountry}
              onAvatarChange={(url) => {
                setAvatar(url);
                setAvatarUrl(url);
              }}
              onSignOut={signOut}
              onSourcesChanged={() => setSourcesVersion((v) => v + 1)}
            />
          ) : (
          <div className="content-wrap">
            <section className="hero">
              <div>
                <p className="eyebrow">
                  {activeCountry.flag} {activeCountry.name}
                </p>
                <h1>{brandName} {text(language, "Database", "قاعدة البيانات")}</h1>
                <p>
                  {ingestMode === "url"
                    ? text(language, "Extract tenders straight from a portal link.", "استخرج العطاءات مباشرة من رابط البوابة.")
                    : text(language, "Upload images to extract tenders automatically.", "ارفع الصور لاستخراج العطاءات تلقائياً.")}
                </p>
              </div>
              {ingestMode === "images" && (
                <button className="primary-button" onClick={openUploader}>
                  <UploadCloud size={17} /> {text(language, "Upload Images", "رفع الصور")}
                </button>
              )}
            </section>

            {ingestMode === "url" && (
              <section className="upload-center url-center">
                <div>
                  <h2>{text(language, "Batch link checker", "فاحص الروابط الدفعي")}</h2>
                  <p>
                    {text(
                      language,
                      "Load a bookmarks file and work through it in batches. Every tender found becomes a review row.",
                      "حمّل ملف إشارات مرجعية واعمل عليه على دفعات. كل عطاء يتم العثور عليه يصبح صفاً للمراجعة.",
                    )}
                  </p>
                </div>
                <div className="center-source">
                  <span>tender_source</span>
                  {sourcePicker()}
                </div>
                <DateRangeCard
                  icon={<CalendarDays size={15} />}
                  title={text(language, "Only tenders published in this range (optional)", "فقط العطاءات المنشورة ضمن هذه الفترة (اختياري)")}
                  from={sinceDate}
                  to={untilDate}
                  onChange={(f, t) => { setSinceDate(f); setUntilDate(t); }}
                  language={language}
                />

                <div className="bm-batch bm-batch--primary">
                  <div className="bm-batch-head">
                    <FileText size={15} />
                    <span>{text(language, "Or run a batch from a bookmarks file", "أو شغّل دفعة من ملف إشارات مرجعية")}</span>
                    <label className="bm-upload">
                      {queue.length
                        ? text(language, "Add more links", "إضافة روابط أخرى")
                        : text(language, "Choose .html", "اختر ملف .html")}
                      <input
                        type="file"
                        accept=".html,.htm,text/html"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) loadBookmarks(f);
                          e.target.value = "";
                        }}
                      />
                    </label>
                  </div>
                  {recentFiles.length > 0 && (
                    <div className="bm-recent">
                      <span className="bm-recent-label">
                        <History size={13} /> {text(language, "Recent files — click to load", "الملفات الأخيرة — انقر للتحميل")}
                      </span>
                      <div className="bm-recent-list">
                        {recentFiles.map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            className="bm-file"
                            title={`${f.name} — ${f.links.length} ${text(language, "links", "روابط")}`}
                            onClick={() => addLinksToQueue(f.links)}
                          >
                            <FileText size={20} />
                            <span className="bm-file-name">{f.name}</span>
                            <span className="bm-file-meta">
                              {f.links.length} {text(language, "links", "روابط")} · {new Date(f.createdAt).toLocaleDateString()}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="bm-paste">
                    <textarea
                      dir="ltr"
                      rows={2}
                      placeholder={text(language, "Paste one or many links (new line, space or comma separated)", "الصق رابطاً أو عدة روابط (سطر جديد أو مسافة أو فاصلة)")}
                      value={linkText}
                      onChange={(e) => setLinkText(e.target.value)}
                    />
                    <button
                      type="button"
                      className="primary-button"
                      disabled={!extractLinks(linkText).length}
                      onClick={() => { addLinksToQueue(extractLinks(linkText)); setLinkText(""); }}
                    >
                      {text(language, "Add to list", "إضافة إلى القائمة")}
                    </button>
                  </div>
                  {queue.length > 0 && (() => {
                    const pendingCount = queue.filter((it) => it.status === "pending" && it.selected !== false).length;
                    const selectedCount = queue.filter((it) => it.selected !== false).length;
                    const failedSelected = queue.filter((it) => it.status === "failed" && it.selected !== false).length;
                    const doneCount = queue.filter((it) => it.status === "done").length;
                    const failedCount = queue.filter((it) => it.status === "failed").length;
                    const skippedCount = queue.filter((it) => it.status === "skipped").length;
                    const nextBatchSize = Math.min(pendingCount, Math.max(1, queueLimit));
                    let pendingSeen = 0;
                    return (
                      <>
                        <div className="bm-select-bar">
                          <span>{text(language, `${selectedCount} of ${queue.length} selected`, `${selectedCount} من ${queue.length} محدد`)}</span>
                          <button type="button" onClick={() => setQueueSelection(() => true)}>{text(language, "All", "الكل")}</button>
                          <button type="button" onClick={() => setQueueSelection((it) => it.status === "failed")} disabled={!failedCount}>
                            {text(language, "Failed only", "الفاشلة فقط")}
                          </button>
                          <button type="button" onClick={() => setQueueSelection(() => false)}>{text(language, "None", "لا شيء")}</button>
                          {!queueRunning && selectedCount > 0 && (
                            <button type="button" className="bm-select-remove" onClick={removeSelectedLinks}>
                              <Trash2 size={11} /> {text(language, "Remove selected", "حذف المحدد")}
                            </button>
                          )}
                        </div>
                        <ul className="bm-list">
                          {queue.map((it, i) => {
                            const inNextBatch = it.status === "pending" && pendingSeen < nextBatchSize;
                            if (it.status === "pending") pendingSeen++;
                            // A re-queued failed link keeps its last error until a new result replaces it.
                            const reason =
                              it.status === "failed" || it.status === "skipped" || it.status === "pending" || it.status === "running" ? it.note || "" : "";
                            return (
                              <li
                                key={it.url + i}
                                className={`bm-item bm-${it.status}${it.status === "pending" && !inNextBatch ? " bm-out" : ""}`}
                              >
                                <input
                                  type="checkbox"
                                  className="bm-check"
                                  checked={it.selected !== false}
                                  disabled={queueRunning && it.status === "running"}
                                  onChange={(e) => setQueue((q) => q.map((x, j) => (j === i ? { ...x, selected: e.target.checked } : x)))}
                                  aria-label={text(language, "Select this link", "تحديد هذا الرابط")}
                                />
                                <span className="bm-num">{i + 1}</span>
                                <span className="bm-status">
                                  {it.status === "running" ? (
                                    <Loader size={13} className="spin" />
                                  ) : it.status === "done" ? (
                                    <CheckCircle2 size={13} />
                                  ) : it.status === "failed" ? (
                                    <AlertCircle size={13} />
                                  ) : it.status === "skipped" ? (
                                    <ArrowRight size={13} />
                                  ) : (
                                    <span className="bm-dot" />
                                  )}
                                </span>
                                <a
                                  className="bm-url"
                                  href={it.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  title={[reason, it.lastSeenAt && `${text(language, "Last checked", "آخر فحص")}: ${new Date(it.lastSeenAt).toLocaleString()}`, it.url].filter(Boolean).join(" — ")}
                                >
                                  {it.url.replace(/^https?:\/\//, "")}
                                </a>
                                {it.status === "pending" && it.lastSeenAt && (
                                  <span className="bm-lastseen">
                                    <History size={11} /> {timeAgo(it.lastSeenAt, language)}
                                  </span>
                                )}
                                {it.durationMs != null && (
                                  <span className="bm-duration">
                                    <Clock size={10} /> {(it.durationMs / 1000).toFixed(1)}s
                                  </span>
                                )}
                                <span
                                  className={`bm-meta${reason ? " bm-meta--reason" : ""}`}
                                  onMouseEnter={reason ? (e) => { const r = e.currentTarget.getBoundingClientRect(); setErrTip({ text: reason, x: r.right, y: r.bottom }); } : undefined}
                                  onMouseLeave={reason ? () => setErrTip(null) : undefined}
                                >
                                  {it.status === "done"
                                    ? `+${it.found}`
                                    : reason
                                      ? reason
                                      : it.status === "skipped"
                                        ? text(language, "no new", "لا جديد")
                                        : it.status === "failed"
                                          ? text(language, "failed", "فشل")
                                          : ""}
                                </span>
                                {it.status === "pending" && i > 0 && (
                                  <button
                                    type="button"
                                    className="bm-starthere"
                                    title={text(language, "Start the queue here — skip everything above", "ابدأ القائمة من هنا — تخطَّ كل ما فوق")}
                                    onClick={() => startFromHere(i)}
                                  >
                                    <PlayCircle size={13} />
                                  </button>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                        <p className="bm-summary">
                          {text(
                            language,
                            `${doneCount} done · ${pendingCount} pending · ${skippedCount} no-new · ${failedCount} failed`,
                            `${doneCount} منجز · ${pendingCount} قيد الانتظار · ${skippedCount} بلا جديد · ${failedCount} فشل`,
                          )}
                          {lastRun && (
                            <>
                              {" · "}
                              <Timer size={11} className="bm-summary-icon" />
                              {text(language, `last run took ${(lastRun.totalMs / 1000).toFixed(1)}s`, `استغرق آخر تشغيل ${(lastRun.totalMs / 1000).toFixed(1)} ث`)}
                              {" · "}
                              <button type="button" className="bm-log-link" onClick={downloadRunLog}>
                                <Download size={11} /> {text(language, "Download log", "تنزيل السجل")}
                              </button>
                            </>
                          )}
                        </p>
                        <div className="bm-actions">
                          <label className="bm-limit">
                            {text(language, "Batch size", "حجم الدفعة")}
                            <input
                              type="number"
                              min={1}
                              max={MAX_QUEUE}
                              value={queueLimitText}
                              disabled={queueRunning}
                              onChange={(e) => setQueueLimitText(e.target.value)}
                              onBlur={() => setQueueLimitText(String(queueLimit))}
                            />
                          </label>
                          {queueRunning ? (
                            <button className="danger-button" onClick={stopQueue}>
                              <X size={15} /> {text(language, "Stop", "إيقاف")}
                            </button>
                          ) : (
                            <button
                              className="primary-button"
                              disabled={!sourceId || !pendingCount || !canWrite}
                              title={!canWrite ? text(language, "Read-only access — ask an admin for editor access", "وصول للقراءة فقط — اطلب صلاحية محرر من المسؤول") : undefined}
                              onClick={() => runQueue()}
                            >
                              <Globe2 size={15} />
                              {doneCount + failedCount + skippedCount > 0
                                ? text(language, `Continue — ${nextBatchSize} more`, `متابعة — ${nextBatchSize} أخرى`)
                                : text(language, `Run ${nextBatchSize} link${nextBatchSize === 1 ? "" : "s"}`, `تشغيل ${nextBatchSize} رابط`)}
                            </button>
                          )}
                          {!queueRunning && failedCount > 0 && (
                            <button
                              className="primary-button bm-rerun"
                              disabled={!sourceId || !failedSelected || !canWrite}
                              title={text(language, "Check the ticked failed links again", "إعادة فحص الروابط الفاشلة المحددة")}
                              onClick={rerunFailed}
                            >
                              <RotateCcw size={15} /> {text(language, `Re-run failed (${failedSelected})`, `إعادة تشغيل الفاشلة (${failedSelected})`)}
                            </button>
                          )}
                          {!queueRunning && (
                            <button className="url-since-clear" onClick={() => setQueue([])}>
                              {text(language, "Clear list", "مسح القائمة")}
                            </button>
                          )}
                        </div>
                      </>
                    );
                  })()}
                </div>

                <details className="url-single">
                  <summary>{text(language, "Or check a single link", "أو تحقق من رابط واحد")}</summary>
                  <div className="url-entry">
                    <input
                      type="url"
                      dir="ltr"
                      placeholder="https://…"
                      value={tenderUrl}
                      onChange={(event) => setTenderUrl(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && tenderUrl.trim() && sourceId && !urlBusy) importFromUrl();
                      }}
                    />
                    <button
                      className="primary-button"
                      disabled={!tenderUrl.trim() || !sourceId || urlBusy || !canWrite}
                      title={!canWrite ? text(language, "Read-only access — ask an admin for editor access", "وصول للقراءة فقط — اطلب صلاحية محرر من المسؤول") : undefined}
                      onClick={importFromUrl}
                    >
                      <Globe2 size={15} />
                      {urlBusy
                        ? text(language, "Reading the page…", "جارٍ قراءة الصفحة…")
                        : text(language, "Extract tenders", "استخراج العطاءات")}
                    </button>
                    <button
                      type="button"
                      className="url-since-clear"
                      disabled={!extractLinks(tenderUrl).length}
                      title={text(language, "Add this link to the batch list above instead of running it now", "أضف هذا الرابط إلى قائمة الدفعة أعلاه بدلاً من تشغيله الآن")}
                      onClick={() => { addLinksToQueue(extractLinks(tenderUrl)); setTenderUrl(""); }}
                    >
                      {text(language, "Add to list", "إضافة إلى القائمة")}
                    </button>
                  </div>
                </details>

                {!sourceId && (
                  <p style={{ margin: 0, color: "#ae5e3c", fontSize: 10, fontWeight: 700 }}>
                    {text(language, "⚠ Select a source before extracting.", "⚠ اختر مصدراً قبل الاستخراج.")}
                  </p>
                )}
                {urlNotice && (
                  <div className="api-error" style={{ borderColor: "#bcd7d3", background: "#f2faf8", color: "#2a6d6f" }}>
                    <CheckCircle2 size={16} />
                    <span>{urlNotice}</span>
                  </div>
                )}
                {urlError && (
                  <div className="api-error">
                    <AlertCircle size={16} />
                    <span>{urlError}</span>
                  </div>
                )}
              </section>
            )}

            {ingestMode === "images" && (
            <section className="upload-center">
              <div>
                <h2>{text(language, "Upload tender documents", "رفع مستندات العطاءات")}</h2>
                <p>{text(language, "Drop an image, PDF, Word (.docx) or text file. Each tender found becomes a row.", "أفلت صورة أو ملف PDF أو Word (.docx) أو نصياً. كل عطاء يتم العثور عليه يصبح صفاً.")}</p>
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
                  accept="image/*,application/pdf,.pdf,.docx,.txt,text/plain"
                  multiple
                  onChange={handleInput}
                />
                <UploadCloud size={27} />
                <span>
                  {files.length
                    ? `${files.length} file${files.length > 1 ? "s" : ""} selected`
                    : text(language, "Drag and drop files here", "اسحب الملفات وأفلتها هنا")}
                </span>
                <button
                  type="button"
                  className="primary-button"
                  onClick={(event) => {
                    event.preventDefault();
                    setShowUpload(true);
                  }}
                >
                  {text(language, "Choose files", "اختيار الملفات")}
                </button>
              </label>

              {uploadedImagePreviews.some(Boolean) && (
                <div className="image-preview-section">
                  {uploadedImagePreviews.map((preview, index) => (
                    preview ? <img key={preview} src={preview} alt={`Uploaded preview ${index + 1}`} className="preview-image" /> : null
                  ))}
                </div>
              )}

              <div className="center-source">
                <span>image_source</span>
                {sourcePicker()}
              </div>
            </section>
            )}

            <section className="table-panel">
              <div className="tender-tabs">
                <span className="tender-tab tender-tab--label">
                  {ingestMode === "approved"
                    ? text(language, "Approved", "معتمد")
                    : text(language, "Under Review", "قيد المراجعة")}
                  <span className={`tab-badge ${ingestMode === "approved" ? "tab-badge-approved" : "tab-badge-review"}`}>
                    {tabTenders.length}
                  </span>
                </span>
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
                    className={`filter-button ${addedFrom === dayISO(0) && addedTo === dayISO(0) ? "active" : ""}`}
                    title={text(language, "Show only tenders added to the system today", "إظهار العطاءات المضافة للنظام اليوم فقط")}
                    onClick={() => {
                      const on = addedFrom === dayISO(0) && addedTo === dayISO(0);
                      setAddedFrom(on ? "" : dayISO(0));
                      setAddedTo(on ? "" : dayISO(0));
                    }}
                  >
                    <CalendarPlus size={15} /> {text(language, "Added today", "أُضيفت اليوم")}
                  </button>
                  <button
                    className={`filter-button ${showFilter ? "active" : ""}`}
                    onClick={() => setShowFilter(!showFilter)}
                  >
                    <Filter size={15} /> {text(language, "Filter", "تصفية")}
                    {(() => {
                      const n = (categoryFilter !== "All" ? 1 : 0) + (pubFrom || pubTo ? 1 : 0) + (addedFrom || addedTo ? 1 : 0);
                      return n > 0 ? <span className="filter-badge">{n}</span> : null;
                    })()}
                  </button>
                  <button className="export-button" onClick={exportCsv}>
                    <Download size={14} /> {text(language, "Export CSV", "تصدير CSV")}
                  </button>
                  {hasRole(role, "admin") && tabTenders.length > 0 && (
                    <>
                      <button className="export-button" onClick={toggleSelectAll}>
                        {allSelected ? <CheckSquare size={14} /> : <Square size={14} />}
                        {allSelected ? text(language, "Deselect all", "إلغاء تحديد الكل") : text(language, "Select all", "تحديد الكل")}
                      </button>
                      {selectedIds.size > 0 && (
                        <button className="export-button export-button--danger" onClick={deleteSelected} disabled={deletingSelected}>
                          <Trash2 size={14} />
                          {deletingSelected
                            ? text(language, "Deleting…", "جارٍ الحذف…")
                            : text(language, `Delete selected (${selectedIds.size})`, `حذف المحدد (${selectedIds.size})`)}
                        </button>
                      )}
                    </>
                  )}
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
                  <DateRangeCard
                    language={language}
                    icon={<CalendarDays size={15} />}
                    title={text(language, "Published date", "تاريخ النشر")}
                    from={pubFrom}
                    to={pubTo}
                    onChange={(f, t) => { setPubFrom(f); setPubTo(t); }}
                  />
                  <DateRangeCard
                    language={language}
                    icon={<CalendarPlus size={15} />}
                    title={text(language, "Added to system", "تاريخ الإضافة للنظام")}
                    from={addedFrom}
                    to={addedTo}
                    onChange={(f, t) => { setAddedFrom(f); setAddedTo(t); }}
                  />
                  <button
                    onClick={() => {
                      setCategoryFilter("All");
                      setPubFrom(""); setPubTo(""); setAddedFrom(""); setAddedTo("");
                    }}
                  >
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
                    {tabTenders.map((tender) => {
                      const open = rowOpen && selected.id === tender.id;
                      const hasDocs = buildViewItems(tender).length > 0 || !!tender.sourceUrl;
                      return (
                      <tr
                        key={tender.id}
                        id={`tender-row-${tender.id}`}
                        className={open ? "selected-row tender-row--open" : selected.id === tender.id ? "selected-row" : ""}
                      >
                        <td colSpan={8}>
                          <div className="tender-card tender-card--compact" onClick={() => toggleRow(tender)}>
                            <div className="card-topline">
                              {hasRole(role, "admin") && (
                                <input
                                  type="checkbox"
                                  className="tender-select-checkbox"
                                  checked={selectedIds.has(tender.id)}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={() => toggleSelectOne(tender.id)}
                                  aria-label={text(language, "Select this tender", "تحديد هذا العطاء")}
                                />
                              )}
                              <strong className="id-cell">#{tender.id || "—"}</strong>
                              <span className={`status ${tender.reviewState.toLowerCase()}`}>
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
                                {tender.sourceUrl && (
                                  <button
                                    className="row-action row-action--icon"
                                    aria-label={text(language, "View source link", "عرض رابط المصدر")}
                                    title={text(language, "View source link", "عرض رابط المصدر")}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      window.open(tender.sourceUrl, "_blank", "noopener");
                                    }}
                                  >
                                    <Globe2 size={15} />
                                  </button>
                                )}
                                {hasDocs && (
                                  <button
                                    className="row-action"
                                    aria-label={text(language, "Preview image / PDF", "معاينة الصورة / PDF")}
                                    title={text(language, "Preview image / PDF", "معاينة الصورة / PDF")}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      openPreview(tender);
                                    }}
                                  >
                                    <Eye size={15} />
                                    <span>{text(language, "Preview", "معاينة")}</span>
                                  </button>
                                )}
                                <button
                                  className="row-action"
                                  aria-expanded={open}
                                  title={text(language, "Review tender", "مراجعة العطاء")}
                                >
                                  {open ? <ChevronUp size={16} /> : <Edit3 size={16} />}
                                  <span>{open ? text(language, "Collapse", "طي") : text(language, "Review tender", "مراجعة العطاء")}</span>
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
                              <Field label="tender_number" value={tender.tenderNumber || "—"} />
                              <Field label="issuing_entity" value={tender.entityName || "—"} />
                              <Field label="notice_type" value={noticeTypeText(language, tender.noticeType, tender.adTypeId)} />
                              <Field label="deadline" value={tender.deadline || "—"} />
                              <Field label="tender_price" value={tender.tenderPrice || "—"} />
                            </div>
                          </div>
                          {open && renderExpanded()}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
                {!tabTenders.length && (
                  <div className="empty-state">
                    {ingestMode === "approved"
                      ? text(language, "No approved tenders yet. Publish some to see them here.", "لا توجد عطاءات معتمدة بعد. انشر بعضها لترى النتائج هنا.")
                      : <>{text(language, "No tenders under review for", "لا توجد عطاءات قيد المراجعة لـ")} {activeCountry.name}.</>}
                  </div>
                )}
              </div>
            </section>
          </div>
          )}
        </main>
      </div>
      {/* Processing Overlay — image upload (has %) or URL extraction (indeterminate) */}
      {((progress > 0 && progress < 100) || urlBusy) && (
        <div className="processing-overlay">
          <div className="processing-spinner">
            <Loader size={48} className="spin" />
            <h3>
              {urlBusy
                ? text(language, "Reading the tender page", "جارٍ قراءة صفحة العطاء")
                : text(language, "Processing Tender Image", "جارٍ معالجة صورة العطاء")}
            </h3>
            <p>
              {urlBusy
                ? text(language, "Fetching & extracting — a listing page can take a minute.", "جارٍ الجلب والاستخراج — قد تستغرق صفحة القائمة دقيقة.")
                : `${progress}% ${text(language, "Complete", "مكتمل")}`}
            </p>
            <div className="progress-bar">
              <span
                className={urlBusy ? "indeterminate" : ""}
                style={urlBusy ? undefined : { width: `${progress}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Image / PDF preview — the old document viewer, now opened on demand from a row. */}
      {previewTender && (() => {
        const pt = previewTender;
        const viewItems = buildViewItems(pt);
        const active = viewItems[Math.min(viewActiveIndex, Math.max(0, viewItems.length - 1))];
        return (
          <div className="modal-backdrop" onClick={() => setPreviewTender(null)}>
            <div className="detail-modal preview-only" onClick={(e) => e.stopPropagation()}>
              <button className="close-button" onClick={() => setPreviewTender(null)}>
                <X size={19} />
              </button>
              <div className="modal-image has-viewer">
                <div className="viewer-toolbar" onClick={(e) => e.stopPropagation()}>
                  <div className="viewer-quicklinks">
                    {active && (
                      <a href={active.url} target="_blank" rel="noreferrer" className="viewer-quicklink" title={text(language, "Open in a new tab", "فتح في تبويب جديد")}>
                        <Download size={13} /> {text(language, "Open document", "فتح المستند")}
                      </a>
                    )}
                    {pt.sourceUrl && (
                      <a href={pt.sourceUrl} target="_blank" rel="noreferrer" className="viewer-quicklink" title={text(language, "Open the source page", "فتح صفحة المصدر")}>
                        <Globe2 size={13} /> {text(language, "Source page", "صفحة المصدر")}
                      </a>
                    )}
                  </div>
                  {viewItems.length > 1 && (
                    <select
                      className="viewer-select"
                      value={viewItems.indexOf(active)}
                      onChange={(e) => setViewActiveIndex(Number(e.target.value))}
                    >
                      {viewItems.map((item, i) => (
                        <option key={item.url} value={i}>{item.label}</option>
                      ))}
                    </select>
                  )}
                </div>
                <div
                  className={`viewer-stage ${active?.kind === "image" ? "clickable" : ""}`}
                  onClick={() => active?.kind === "image" && setFullScreenImage(active.url)}
                  role={active?.kind === "image" ? "button" : undefined}
                  tabIndex={active?.kind === "image" ? 0 : -1}
                  title={active?.kind === "image" ? "View full image" : undefined}
                  onKeyDown={(event) => {
                    if (active?.kind === "image" && (event.key === "Enter" || event.key === " ")) setFullScreenImage(active.url);
                  }}
                >
                  {!active ? (
                    <div className="viewer-unsupported">
                      <FileImage size={42} aria-label="No source image" />
                      <span>{text(language, "No image or document attached to this tender.", "لا توجد صورة أو مستند مرفق بهذا العطاء.")}</span>
                    </div>
                  ) : active.kind === "image" ? (
                    <>
                      <img src={active.url} alt="Tender source" />
                      <span className="image-watermark">{brandName}</span>
                      <span className="image-view-hint">{text(language, "Click to view full image", "اضغط لعرض الصورة كاملة")}</span>
                    </>
                  ) : active.kind === "pdf" ? (
                    <iframe
                      className="modal-pdf-frame"
                      src={active.url}
                      title={text(language, "Attached document", "المستند المرفق")}
                    />
                  ) : (
                    <div className="viewer-unsupported">
                      <FileText size={30} />
                      <span>{text(language, "No inline preview for this file — open it above.", "لا تتوفر معاينة لهذا الملف — افتحه من الأعلى.")}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
      {publishWarn && (() => {
        const missing = missingFieldsFor(selected);
        return (
          <div className="modal-backdrop" onClick={() => setPublishWarn(false)}>
            <div className="summary-modal" onClick={(e) => e.stopPropagation()}>
              <div className="summary-badge" style={{ background: "#fbecd9", color: "#a9691f" }}>
                <AlertCircle size={32} />
              </div>
              <h2>
                {missing.length
                  ? text(language, "Some fields are missing", "بعض الحقول ناقصة")
                  : text(language, "All fields set", "اكتملت الحقول")}
              </h2>
              <p>
                {missing.length
                  ? text(
                      language,
                      "Fill each one, or mark it N/A if it doesn't apply. Notice type, categories, source and valid dates are required.",
                      "املأ كل حقل، أو اضغط \"غير مطلوب\" إن كان لا ينطبق. نوع العطاء والفئات والمصدر والتواريخ الصحيحة مطلوبة.",
                    )
                  : text(language, "This tender is ready to publish.", "هذا العطاء جاهز للنشر.")}
              </p>
              {missing.length > 0 && (
                <ul className="warn-field-list">
                  {missing.map((f) => (
                    <li key={f.key}>
                      <button
                        type="button"
                        className="warn-field-jump"
                        onClick={() => {
                          setPublishWarn(false);
                          setFocusFieldKey(String(f.key));
                          setEditingTenderId(selected.id);
                        }}
                      >
                        {text(language, f.en, f.ar)}
                      </button>
                      {!HARD_FIELDS.has(String(f.key)) && (
                        <button
                          type="button"
                          className="field-waive"
                          onClick={() => updateTender(selected.id, f.key as string, "N/A")}
                        >
                          {text(language, "Mark N/A", "غير مطلوب")}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <div className="summary-actions">
                <button
                  className="primary-button full-width"
                  onClick={() => {
                    setPublishWarn(false);
                    setFocusFieldKey(missing[0] ? String(missing[0].key) : null);
                    setEditingTenderId(selected.id);
                  }}
                >
                  {text(language, "Go back & edit", "العودة والتعديل")}
                </button>
                {/* IDs and real dates are required by the TenderJo handoff — no "publish anyway" while one is missing. */}
                {!missing.some((f) => HARD_FIELDS.has(String(f.key))) && (
                  <button
                    className="summary-dismiss"
                    onClick={() => {
                      setPublishWarn(false);
                      approveTender();
                    }}
                  >
                    {missing.length
                      ? text(language, "Publish anyway", "نشر على أي حال")
                      : text(language, "Publish", "نشر")}
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}
      {showUpload && (
        <div className="modal-backdrop">
          <div className="upload-modal">
            <div className="modal-header">
              <div>
                <span className="eyebrow">
                  {text(language, "UPLOAD TENDER", "رفع العطاء")} · {activeCountry.flag} {activeCountry.name}
                </span>
                <h2>{text(language, "Upload tender document", "رفع مستند العطاء")}</h2>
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
                accept="image/*,application/pdf,.pdf,.docx,.txt,text/plain"
                multiple
                onChange={handleInput}
              />
              <UploadCloud size={32} />
              <strong>
                {files.length
                  ? `${files.length} ${text(language, "file(s) ready", "ملف جاهز")}`
                  : text(language, "Drag and drop tender files here", "اسحب ملفات العطاءات وأفلتها هنا")}
              </strong>
              <span>
                {text(language, "Images, PDF, Word (.docx) or text. Multiple tenders in one file are split into individual records.", "صور، PDF، Word (.docx) أو نص. يتم فصل العطاءات المتعددة في الملف الواحد إلى سجلات منفصلة.")}
              </span>
              <em>Browse files</em>
            </label>

            {uploadedImagePreviews.some(Boolean) && (
              <div className="upload-preview">
                {uploadedImagePreviews.map((preview, index) => (
                  preview ? <img key={preview} src={preview} alt={`Preview ${index + 1}`} /> : null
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
              <div className="source-card-picker">{sourcePicker()}</div>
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
              disabled={!files.length || !sourceId || (progress > 0 && progress < 100) || !canWrite}
              title={!canWrite ? text(language, "Read-only access — ask an admin for editor access", "وصول للقراءة فقط — اطلب صلاحية محرر من المسؤول") : undefined}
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
      {blockingNotice && (
        <div className="modal-backdrop" onClick={() => setBlockingNotice(null)}>
          <div className="summary-modal" onClick={(e) => e.stopPropagation()}>
            <div className="summary-badge" style={{ background: "#e7f3f1", color: "#2a6d6f" }}>
              <CheckCircle2 size={34} />
            </div>
            <h2>{text(language, "Nothing new to import", "لا يوجد جديد للاستيراد")}</h2>
            <p>{blockingNotice}</p>
            <div className="summary-actions">
              <button className="primary-button full-width" onClick={() => setBlockingNotice(null)}>
                {text(language, "OK, got it", "حسناً، فهمت")}
              </button>
            </div>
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
              {extractionSummary.via === "batch"
                ? language === "ar"
                  ? `تم استخراج ${extractionSummary.tenders} عطاء من قائمة الروابط وحفظها في قاعدة البيانات.`
                  : `${extractionSummary.tenders} tender${extractionSummary.tenders === 1 ? "" : "s"} extracted from the link batch and saved to the database.`
                : extractionSummary.via === "url"
                  ? language === "ar"
                    ? `تم استخراج ${extractionSummary.tenders} عطاء من الرابط وحفظها في قاعدة البيانات.`
                    : `${extractionSummary.tenders} tender${extractionSummary.tenders === 1 ? "" : "s"} extracted from the link and saved to the database.`
                  : language === "ar"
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
                {extractionSummary.via === "image" ? <ImageIcon size={18} /> : <Globe2 size={18} />}
                <strong>
                  {extractionSummary.via === "image"
                    ? extractionSummary.images - extractionSummary.failed
                    : extractionSummary.failed}
                </strong>
                <span>
                  {extractionSummary.via === "image"
                    ? text(language, "Images read", "صور مقروءة")
                    : text(language, "Pages failed", "صفحات فشلت")}
                </span>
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
                {extractionSummary.via === "image"
                  ? language === "ar"
                    ? `تعذّر قراءة ${extractionSummary.failed} صورة. أعد رفعها أو قصّها إلى أجزاء أصغر.`
                    : `${extractionSummary.failed} image${extractionSummary.failed === 1 ? "" : "s"} could not be read — re-upload or split into smaller crops.`
                  : language === "ar"
                    ? `تعذّر فتح ${extractionSummary.failed} رابط.`
                    : `${extractionSummary.failed} link${extractionSummary.failed === 1 ? "" : "s"} could not be opened.`}
              </div>
            )}
            {extractionSummary.duplicates != null && extractionSummary.duplicates > 0 && (
              <div className="summary-warn" style={{ borderColor: "#c7d9d6", background: "#f1f8f6", color: "#2a6d6f" }}>
                <CheckCircle2 size={13} />
                {language === "ar"
                  ? `${extractionSummary.duplicates} عطاء تم سحبه سابقاً (نفس رقم العطاء) — تم تجاهله.`
                  : `${extractionSummary.duplicates} tender${extractionSummary.duplicates === 1 ? "" : "s"} already pulled earlier (same tender number) — skipped.`}
              </div>
            )}
            {extractionSummary.message && (
              <div className="summary-warn" style={{ borderColor: "#c7d9d6", background: "#f1f8f6", color: "#2a6d6f" }}>
                <CheckCircle2 size={13} />
                {extractionSummary.message}
              </div>
            )}
            {extractionSummary.via === "url" && extractionSummary.sourceUrl && (
              <div className="summary-watch">
                <button
                  className="ghost-button"
                  disabled={watchAdd === "adding" || watchAdd === "done" || watchAdd === "exists"}
                  onClick={async () => {
                    setWatchAdd("adding");
                    try {
                      const res = await fetch("/api/watchlists/append", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ country: countryCode, url: extractionSummary.sourceUrl }),
                      });
                      const d = (await res.json().catch(() => ({}))) as { added?: number };
                      setWatchAdd(!res.ok ? "err" : d.added ? "done" : "exists");
                    } catch {
                      setWatchAdd("err");
                    }
                  }}
                >
                  <List size={14} />
                  {watchAdd === "done"
                    ? text(language, `Added to ${countryCode} scheduled links`, `أُضيف إلى روابط ${countryCode} المجدولة`)
                    : watchAdd === "exists"
                      ? text(language, "Already scheduled", "مجدول بالفعل")
                      : watchAdd === "err"
                        ? text(language, "Could not add — use the Scheduled tab", "تعذّرت الإضافة — استخدم تبويب المجدولة")
                        : watchAdd === "adding"
                          ? text(language, "Adding…", "جارٍ الإضافة…")
                          : text(
                              language,
                              `Add this page to ${countryCode} scheduled links`,
                              `أضف هذه الصفحة إلى روابط ${countryCode} المجدولة`,
                            )}
                </button>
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
                    setRowOpen(true);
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
      {errTip && (
        <div className="bm-tip" style={{ left: Math.min(errTip.x, window.innerWidth - 16), top: errTip.y + 6 }}>{errTip.text}</div>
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

// `wide` = spans both columns (long text: titles, descriptions, category lists).
function Field({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? "detail-wide" : undefined}>
      <span>{columnLabel(label)}</span>
      <strong dir="auto">{value}</strong>
    </div>
  );
}

function Root() {
  const [authed, setAuthed] = useState(() => !!getToken());
  return authed ? <App /> : <Login onAuth={() => setAuthed(true)} />;
}

createRoot(document.getElementById("root")!).render(<Root />);
