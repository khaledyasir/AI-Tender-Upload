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
  ArrowUp,
  RotateCcw,
  ArrowUpDown,
  House,
  ListFilter,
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
  Pin,
  PlayCircle,
  Clock,
  Timer,
  CheckSquare,
  Square,
  Trash2,
  RefreshCw,
  Copy,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import "./styles.css";
import "./review.css";
import { Select } from "./Select";
import { askAlert, askConfirm, askTyped, DialogHost } from "./dialogs";
import { CategoryMultiSelect, getCategoryLabel, getParentId } from "./CategoryTreeSelect";
import { SearchSelect, SearchItem } from "./SearchSelect";
import { DatePicker } from "./DatePicker";
import { installTooltips } from "./tooltips";
import { ReviewCard } from "./ReviewCard";
import { onlyAllowed, setAllowedCountries, clearToken, getToken, getUser, getAvatar, setAvatar, getRole, hasRole } from "./auth";
import { loadDraft, saveDraft, clearDraft } from "./drafts";
import { CountryPicker } from "./CountryPicker";
import { DateRangePicker, describeRange } from "./DateRangePicker";
import { Home as HomePage } from "./Home";
import { RunReport, RunReportData, RunReportEntry } from "./RunReport";
import { ProfileMenu } from "./ProfileMenu";
import { Profile } from "./Profile";
import { Usage } from "./Usage";
import { Users } from "./Users";
import { Settings } from "./Settings";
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
  reviewMissing,
  tidyLink,
  cleanLinks,
  isSocialLink,
  getLang,
  saveLang,
  weekAfter,
  problemText,
  friendlyError,
  formatUploadDate,
  timeAgo,
} from "./lib";
import pkg from "../package.json";


// ISO dates compare as strings. A bound is only active when set; a tender with no
// readable date can't be placed in a range, so it's hidden while one is active.
const inRange = (d: string, from: string, to: string) => (!from && !to) || (!!d && (!from || d >= from) && (!to || d <= to));

// Local-calendar YYYY-MM-DD, `n` days from today (negative = past).
const dayISO = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString("sv-SE");
};

type RunLogEntry = {
  url: string;
  status: QueueItem["status"];
  reason: string;
  tendersFound: number;
  tendersSaved: number;
  durationMs: number;
};

function App() {
  const visibleCountries = onlyAllowed(countries); // only the countries this account may use
  const [countryCode, setCountryCode] = useState(() => (visibleCountries.some((c) => c.code === "JO") ? "JO" : visibleCountries[0].code));
  const [language, setLanguageState] = useState<"en" | "ar">(getLang); // Arabic unless the user switched to English
  const setLanguage = (l: "en" | "ar") => { setLanguageState(l); saveLang(l); };
  const [tenders, setTenders] = useState<Tender[]>([]);
  const [loadingTenders, setLoadingTenders] = useState(true);
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [adTypes, setAdTypeList] = useState<AdType[]>([]);
  const [sourcesVersion, setSourcesVersion] = useState(0); // bumped when an admin changes sources

  // The live ad-type list (IFB, RFQ, RFP, …), once; the tender stores the id.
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
  // Review cards are always editable and autosave shortly after a change; a refresh must not
  // overwrite a tender whose edit has not reached the server yet.
  const dirtyRef = useRef(new Set<number>());
  const localEditRef = useRef(new Set<number>()); // approved tenders being edited: kept on screen, not saved until re-approved
  const keepDirty = (fresh: Tender[]) => (prev: Tender[]) =>
    fresh.map((t) => (dirtyRef.current.has(t.id) || localEditRef.current.has(t.id) ? prev.find((x) => x.id === t.id) ?? t : t));
  const refreshTenders = async () => {
    try {
      const data = await (await fetch(tendersUrl)).json();
      if (Array.isArray(data)) setTenders(keepDirty(data.map(completeTender)));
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
      primary: (language === "ar" ? r.name_ar || r.name_en : r.name_en || r.name_ar) || "-",
      secondary: language === "ar" ? r.name_en : r.name_ar,
      badge: r.live_id ? undefined : text(language, "pending", "معلّق"),
      data: r,
    }));
  };
  // Portals/newspapers are a short per-country list (already loaded), filter locally.
  const searchSources = async (q: string): Promise<SearchItem[]> => {
    const n = q.trim().toLowerCase();
    return sources
      .filter((s) => !n || `${s.name_en} ${s.name_ar}`.toLowerCase().includes(n))
      .map((s) => ({
        id: s.id,
        primary: (language === "ar" ? s.name_ar || s.name_en : s.name_en || s.name_ar) || "-",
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
      if (!res.ok || !row.id) throw new Error(problemText(res.status, row.error, language));
      setSources((cur) => (cur.some((s) => s.id === row.id) ? cur : [...cur, row]));
      return row;
    } catch (err) {
      void askAlert(`${text(language, "Could not add the source", "تعذرت إضافة المصدر")}: ${friendlyError(err, language)}`);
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
          placeholder={text(language, "Pick a source", "اختر مصدراً")}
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
  // Links always come from "Search Engine" for the active country, so data entry never has to
  // pick a source there. If a country has none, fall back to a picker (urlSourcePick).
  const searchEngineSource = useMemo(
    () => sources.find((x) => x.region === countryCode && /search engine/i.test(x.name_en)),
    [sources, countryCode],
  );
  const [urlSourcePick, setUrlSourcePick] = useState("");
  const urlSourceId = searchEngineSource ? String(searchEngineSource.id) : urlSourcePick;
  const [isDragging, setIsDragging] = useState(false);
  const [progress, setProgress] = useState(0);
  const [previewIdx, setPreviewIdx] = useState(0); // which uploaded file the inline viewer shows
  const [ingestMode, setIngestMode] = useState<"home" | "images" | "url" | "review" | "approved" | "scheduled" | "profile" | "usage" | "users" | "settings">("home");
  const username = getUser();
  const role = getRole();
  const canWrite = hasRole(role, "editor"); // client-side UX only, server is the real gate on every write route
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
  const [urlError, setUrlError] = useState("");
  const [urlNotice, setUrlNotice] = useState(""); // e.g. "nothing new since <date>"
  const [sinceDate, setSinceDate] = useState(""); // only import tenders published on/after this
  const [untilDate, setUntilDate] = useState(""); // ...and on/before this
  const [queue, setQueue] = useState<QueueItem[]>([]); // bookmark-file batch
  // The link list has ONE rule: ticked links are the ones that get checked. A link
  // that finishes (done / no new) un-ticks itself, so the button always means "what is left".
  const [queueFilter, setQueueFilter] = useState<"all" | "pending" | "done" | "skipped" | "failed">("all");
  const [queueSearch, setQueueSearch] = useState("");
  const [pickN, setPickN] = useState(""); // "tick only the first N shown"; "" = all links in the list
  useEffect(() => { setPickN(""); }, [queue.length]); // a new / changed list starts at "all of it" again
  const [queueRunning, setQueueRunning] = useState(false);
  const queueStopRef = useRef(false); // set by the Stop button; also checked between links
  const abortRef = useRef(new Set<AbortController>()); // cancels the links being checked right now
  const jobRef = useRef(new Set<string>()); // ids of the links being checked, so Stop can cancel them on the server by name
  // How many links are checked at the same time. Only an admin sets it (profile menu > Settings); nobody else can change it.
  const [reread, setReread] = useState(false); // also read pages that look unchanged since the last visit
  const rereadOnceRef = useRef(false); // set by the ▶ button on one row: that link is always read again
  const [serverMaxLinks, setServerMaxLinks] = useState(3);
  const [serverMaxSocial, setServerMaxSocial] = useState(3); // Facebook / Instagram links at once
  useEffect(() => {
    fetch("/api/settings").then((r) => (r.ok ? r.json() : null)).then((v: { maxParallelLinks?: number; maxSocialLinks?: number } | null) => { if (v?.maxParallelLinks) setServerMaxLinks(v.maxParallelLinks); if (v?.maxSocialLinks) setServerMaxSocial(v.maxSocialLinks); }).catch(() => {});
  }, []);
  const [stopping, setStopping] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const followRef = useRef(true); // the list scrolls along with the running link until the user scrolls it themselves
  const [lastRun, setLastRun] = useState<{
    totalMs: number;
    entries: RunLogEntry[];
    savedCount: number;
    failed: number;
    noNew: number;
    stopped: boolean;
    slowedTo?: number; // the run backed off to this many at once
    rechecked?: number; // links looked at a second time on their own
  } | null>(null);
  // Saved bookmarks: the queue persists per country, so uploading a bookmarks
  // file today and coming back tomorrow shows the same list, still clickable
  //, it's not just in-memory state that a reload throws away.
  const queueLoadedForRef = useRef<string | null>(null); // which country's queue is currently in `queue`
  useEffect(() => {
    queueLoadedForRef.current = null;
    setQueue([]); // never show (or save under the new country) the previous country's list
    let stale = false; // a slow reply for the country we just left must not overwrite this one
    fetch(`/api/bookmark-queue?country=${countryCode}`)
      .then((r) => r.json())
      .then((d: { items?: QueueItem[] }) => {
        if (stale) return;
        // nothing is running when the page loads, so a link saved as "running" is simply waiting again
        const seen = new Set<string>();
        setQueue(Array.isArray(d.items) ? d.items.flatMap((it) => {
          // links saved before the tidy-up (CSV leftovers, rss.app feeds, trailing slashes) are repaired here, before anything is shown or run
          const url = tidyLink(it.url);
          if (!url || seen.has(url)) return [];
          seen.add(url);
          const fixed = url === it.url ? it : { ...it, url };
          const base = fixed.status === "running" ? { ...fixed, status: "pending" as const } : fixed;
          // lists saved before "finished links un-tick themselves": don't re-run what is already done
          return [base.selected === undefined && (base.status === "done" || base.status === "skipped") ? { ...base, selected: false } : base];
        }) : []);
        queueLoadedForRef.current = countryCode;
      })
      .catch(() => { if (!stale) queueLoadedForRef.current = countryCode; });
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countryCode]);
  useEffect(() => {
    if (queueLoadedForRef.current !== countryCode) return; // don't clobber the saved queue before it's loaded
    const t = setTimeout(() => {
      fetch("/api/bookmark-queue", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ country: countryCode, items: queue.map((it) => (it.status === "running" ? { ...it, status: "pending" } : it)) }),
      }).catch(() => {});
    }, 800);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue]);

  const [uploadError, setUploadError] = useState("");
  const [fullScreenImage, setFullScreenImage] = useState<string | null>(null);
  // "Back to top" arrow: appears once the page has been scrolled down a screenful.
  const [showTop, setShowTop] = useState(false);
  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 480);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  const scrollToTop = () => {
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: calm ? "auto" : "smooth" });
  };
  const [rowOpen, setRowOpen] = useState(false); // the selected tender's row is expanded inline
  const [previewTender, setPreviewTender] = useState<Tender | null>(null); // image/PDF preview overlay
  const [showFilter, setShowFilter] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("All");
  // Date filters (YYYY-MM-DD from <input type="date">; "" = open-ended)
  const [pubFrom, setPubFrom] = useState("");
  const [pubTo, setPubTo] = useState("");
  const [addedFrom, setAddedFrom] = useState("");
  const [addedTo, setAddedTo] = useState("");
  // Review / Approved filter bar. Remembered per user so the data-entry person comes back to the same view.
  const FILTER_KEY = `tj.filters.${username || "anon"}`;
  type SavedFilters = {
    origin: "all" | "image" | "link"; source: number; entity: string; notice: number; status: string;
    completeness: "all" | "ready" | "missing"; deadFrom: string; deadTo: string; sortBy: "newest" | "deadline" | "publish" | "oldest" | "id";
  };
  const savedFilters = useMemo<Partial<SavedFilters>>(() => {
    try { return JSON.parse(localStorage.getItem(FILTER_KEY) || "{}"); } catch { return {}; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [originFilter, setOriginFilter] = useState<SavedFilters["origin"]>(savedFilters.origin ?? "all");
  const [sourceFilter, setSourceFilter] = useState(savedFilters.source ?? 0);
  const [entityFilter, setEntityFilter] = useState(savedFilters.entity ?? "");
  const [noticeFilter, setNoticeFilter] = useState(savedFilters.notice ?? 0);
  const [statusFilter, setStatusFilter] = useState(savedFilters.status ?? "");
  const [completeness, setCompleteness] = useState<SavedFilters["completeness"]>(savedFilters.completeness ?? "all");
  const [deadFrom, setDeadFrom] = useState(savedFilters.deadFrom ?? "");
  const [deadTo, setDeadTo] = useState(savedFilters.deadTo ?? "");
  const [sortBy, setSortBy] = useState<SavedFilters["sortBy"]>(savedFilters.sortBy ?? "newest");
  const [runIds, setRunIds] = useState<Set<number> | null>(null); // tenders saved by the last run
  const [thisRun, setThisRun] = useState(false); // filter chip: only those
  useEffect(() => {
    try {
      localStorage.setItem(FILTER_KEY, JSON.stringify({
        origin: originFilter, source: sourceFilter, entity: entityFilter, notice: noticeFilter, status: statusFilter,
        completeness, deadFrom, deadTo, sortBy,
      } satisfies SavedFilters));
    } catch { /* private window / storage blocked, filters just won't persist */ }
  }, [FILTER_KEY, originFilter, sourceFilter, entityFilter, noticeFilter, statusFilter, completeness, deadFrom, deadTo, sortBy]);
  const [report, setReport] = useState<RunReportData | null>(null); // end-of-run popup
  const [runProgress, setRunProgress] = useState<{ done: number; total: number; second?: boolean } | null>(null);
  const [uploadedImagePreviews, setUploadedImagePreviews] = useState<string[]>([]);
  const [editingTenderId, setEditingTenderId] = useState<number | null>(null);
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
    visibleCountries.find((country) => country.code === countryCode) ?? visibleCountries[0];
  const brandName = activeCountry.code === "JO"
    ? "TenderJo"
    : `Tender${activeCountry.code}`;
  // A tender extracted from a portal link carries its source URL; anything else
  // came in through the image/document uploader.
  const tenderKind = (t: Tender): "images" | "url" => (t.sourceUrl?.trim() ? "url" : "images");
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const ent = entityFilter.trim().toLowerCase();
    const list = tenders.filter((tender) => {
      if (tender.country !== countryCode) return false;
      // The filter lists the 28 top-level categories; a tender matches when any
      // of its (sub)categories sits under the chosen one.
      if (categoryFilter !== "All" && !tender.categoryIds.some((c) => String(getParentId(c)) === categoryFilter)) return false;
      if (originFilter !== "all" && tenderKind(tender) !== (originFilter === "link" ? "url" : "images")) return false;
      if (sourceFilter && tender.sourceId !== sourceFilter) return false;
      if (noticeFilter && tender.adTypeId !== noticeFilter) return false;
      if (statusFilter && tender.tenderStatus !== statusFilter) return false;
      if (ent && !(tender.entityName || "").toLowerCase().includes(ent)) return false;
      if (thisRun && !runIds?.has(tender.id)) return false;
      if (completeness !== "all") {
        const missing = reviewMissing(tender).length > 0;
        if ((completeness === "missing") !== missing) return false;
      }
      if (!inRange(toISODate(tender.publishDate), pubFrom, pubTo)) return false;
      if (!inRange(toISODate(tender.deadline), deadFrom, deadTo)) return false;
      if (!inRange(toISODate(tender.uploadedAt), addedFrom, addedTo)) return false;
      return !q || `${tender.tndrNameEn} ${tender.tndrNameAr} ${tender.entityName} ${tender.tenderNumber} ${tender.id}`.toLowerCase().includes(q);
    });
    // Tenders with no readable date sort last for the date-based orders.
    const dateKey = (v: string, fallback: string) => toISODate(v) || fallback;
    const cmp: Record<SavedFilters["sortBy"], (a: Tender, b: Tender) => number> = {
      newest: (a, b) => b.id - a.id,
      oldest: (a, b) => a.id - b.id,
      id: (a, b) => a.id - b.id,
      deadline: (a, b) => dateKey(a.deadline, "9999").localeCompare(dateKey(b.deadline, "9999")),
      publish: (a, b) => dateKey(b.publishDate, "0000").localeCompare(dateKey(a.publishDate, "0000")),
    };
    return list.sort(cmp[sortBy]);
  }, [categoryFilter, countryCode, query, tenders, pubFrom, pubTo, addedFrom, addedTo, deadFrom, deadTo, originFilter, sourceFilter, noticeFilter, statusFilter, entityFilter, completeness, thisRun, runIds, sortBy]);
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
  // just those, replaces the old all-or-nothing database wipe.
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
  // Delete tenders in batches of 500 (the server's limit per request). Returns "" when all went through,
  // otherwise a plain explanation of what stopped it, and how many were already deleted.
  const bulkDelete = async (ids: number[]): Promise<string> => {
    let done = 0;
    try {
      for (let i = 0; i < ids.length; i += 500) {
        const res = await fetch("/api/tenders/bulk-delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: ids.slice(i, i + 500) }) });
        if (!res.ok) {
          const d = (await res.json().catch(() => ({}))) as { error?: string };
          const why = problemText(res.status, d.error, language);
          return done ? `${text(language, `${done} were deleted before it stopped.`, `تم حذف ${done} قبل أن يتوقف.`)} ${why}` : why;
        }
        done += Math.min(500, ids.length - i);
      }
      return "";
    } catch (err) {
      return friendlyError(err, language);
    }
  };
  const deleteSelected = async () => {
    if (!selectedIds.size) return;
    if (!(await askConfirm(text(language, `Delete ${selectedIds.size} selected tender(s)? This can't be undone.`, `حذف ${selectedIds.size} عطاء محدد؟ لا يمكن التراجع.`)))) return;
    setDeletingSelected(true);
    const ids = Array.from(selectedIds);
    const problem = await bulkDelete(ids);
    if (!problem) setSelectedIds(new Set());
    await refreshTenders();
    setDeletingSelected(false);
    if (problem) void askAlert(`${text(language, "The tenders could not be deleted.", "تعذر حذف العطاءات.")} ${problem}`);
  };
  // Nav badge, a stable country-wide count, unaffected by the category/search
  // filters (those only apply to whichever list is currently on screen).
  const approvedCount = useMemo(
    () => tenders.filter((t) => t.country === countryCode && t.reviewState === "Approved").length,
    [tenders, countryCode],
  );
  const reviewCount = useMemo(
    () => tenders.filter((t) => t.country === countryCode && t.reviewState !== "Approved").length,
    [tenders, countryCode],
  );

  const homeStats = useMemo(() => {
    const mine = tenders.filter((t) => t.country === countryCode);
    const review = mine.filter((t) => t.reviewState !== "Approved");
    const ready = review.filter((t) => !reviewMissing(t).length).length;
    return {
      review: review.length,
      approved: mine.length - review.length,
      ready,
      missing: review.length - ready,
      addedToday: mine.filter((t) => toISODate(t.uploadedAt) === dayISO(0)).length,
      linksWaiting: queue.filter((q) => q.status === "pending").length,
      linksFailed: queue.filter((q) => q.status === "failed").length,
    };
  }, [tenders, countryCode, queue]);
  const filterSources = useMemo(() => {
    const m = new Map<number, string>();
    tenders.forEach((t) => { if (t.country === countryCode && t.sourceId && !m.has(t.sourceId)) m.set(t.sourceId, t.sourceName || ""); });
    return Array.from(m, ([id, name]) => ({ id, name }));
  }, [tenders, countryCode]);
  const clearAllFilters = () => {
    setQuery(""); setCategoryFilter("All"); setOriginFilter("all"); setSourceFilter(0); setEntityFilter("");
    setNoticeFilter(0); setStatusFilter(""); setCompleteness("all"); setPubFrom(""); setPubTo("");
    setDeadFrom(""); setDeadTo(""); setAddedFrom(""); setAddedTo(""); setThisRun(false);
  };

  const sourceLabel = (id?: number | null) => {
    const s = sources.find((row) => row.id === id);
    return s ? (language === "ar" ? s.name_ar : s.name_en) : "";
  };

  const selectFiles = (nextFiles: File[], append = false) => {
    // images, PDFs, .docx and .txt, the server accepts all of these
    const ok = nextFiles.filter(
      (f) =>
        /^(image\/(jpeg|png|webp|gif)|application\/pdf|text\/plain)$/.test(f.type) ||
        /\.(png|jpe?g|webp|gif|pdf|docx|txt)$/i.test(f.name),
    );
    const all = append ? [...files, ...ok.filter((f) => !files.some((x) => x.name === f.name && x.size === f.size))] : ok;
    setFiles(all);
    if (!append) setPreviewIdx(0);
    setUploadError("");
    // only images get a thumbnail; PDFs/docs keep an empty slot so indexes line up
    Promise.all(
      all.map((file) =>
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
  const removeFile = (i: number) => {
    setFiles((cur) => cur.filter((_, j) => j !== i));
    setUploadedImagePreviews((cur) => cur.filter((_, j) => j !== i));
    setPreviewIdx((p) => Math.max(0, Math.min(p, files.length - 2)));
  };
  const clearFiles = () => {
    setFiles([]);
    setUploadedImagePreviews([]);
    setPreviewIdx(0);
    setUploadError("");
  };
  // Blob URLs so PDFs / images can be viewed full-size before anything is uploaded.
  const fileUrls = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => fileUrls.forEach((u) => URL.revokeObjectURL(u)), [fileUrls]);
  const handleDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setIsDragging(false);
    selectFiles(Array.from(event.dataTransfer.files), files.length > 0);
  };
  const handleInput = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) {
      selectFiles(Array.from(event.target.files), files.length > 0);
      event.target.value = ""; // picking the same file again should still fire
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
          problemText(response.status, errorPayload?.error || errorPayload?.message, language),
        );
      }
      setProgress(72);
      const result = (await response.json()) as {
        tenders?: (Partial<Tender> & { fileIndex?: number })[];
        errors?: { image: number; error: string }[];
      };
      const extracted = result.tenders ?? [];
      const failedImages = result.errors ?? [];
      // a local copy of each image/PDF, so a failed one can be opened from the report afterwards
      const viewOf = (file: File) =>
        file.type.startsWith("image/") ? { viewUrl: URL.createObjectURL(file), viewKind: "image" as const }
        : file.type === "application/pdf" ? { viewUrl: URL.createObjectURL(file), viewKind: "pdf" as const }
        : {};
      if (!extracted.length) {
        // nothing could be read: show every file as failed (with its picture) instead of one raw error line
        const why = new Map(failedImages.map((f) => [f.image - 1, f.error]));
        const entries: RunReportEntry[] = files.map((file, i) => ({
          label: file.name,
          status: "failed",
          reason: why.get(i) || text(language, "No tender was found in this image.", "لم يتم العثور على عطاء في هذه الصورة."),
          found: 0,
          saved: 0,
          durationMs: 0,
          ...viewOf(file),
        }));
        setProgress(100);
        setReport({ via: "image", added: 0, checked: files.length, noNew: 0, failed: entries.length, duplicates: 0, durationMs: 0, ids: [], entries });
        setTimeout(() => setProgress(0), 400);
        return; // the files stay in the upload list so they can be fixed and tried again
      }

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
      const uploadStartedAt = Date.now();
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

      // Per-file results for the end-of-run report (the server's error index is 1-based).
      const failedByFile = new Map(failedImages.map((f) => [f.image - 1, f.error]));
      const entries: RunReportEntry[] = files.map((file, i) => {
        const idxs = extracted.map((t, j) => (t.fileIndex === i ? j : -1)).filter((j) => j >= 0);
        const saved = idxs.filter((j) => results[j]?.id && !results[j]?.duplicate).length;
        const err = failedByFile.get(i);
        return {
          label: file.name,
          status: err ? "failed" : saved ? "done" : "skipped",
          reason: err || (idxs.length && !saved ? text(language, "Already on file", "موجود مسبقاً") : ""),
          found: idxs.length,
          saved,
          durationMs: 0,
          ...viewOf(file),
        };
      });
      const savedIds = completeExtracted.filter((t, j) => t.id && !results[j]?.duplicate).map((t) => t.id);
      setProgress(100);
      setFiles([]);
      setUploadedImagePreviews([]);
      setReport({
        via: "image",
        added: savedIds.length,
        checked: files.length,
        noNew: entries.filter((e) => e.status === "skipped").length,
        failed: failedImages.length,
        duplicates: serverDupes,
        durationMs: Date.now() - uploadStartedAt,
        ids: savedIds,
        entries,
      });
      setTimeout(() => setProgress(0), 400);
    } catch (error) {
      const message = friendlyError(error, language);
      setUploadError(
        `${text(language, "We could not read these files.", "تعذرت قراءة هذه الملفات.")} ${message} ${text(language, "No tender was added.", "لم تتم إضافة أي عطاء.")}`,
      );
      setProgress(100);
    }
  };
  // Extract one portal URL. Never throws, returns tenders, a skip reason, or an
  // error string, so a batch can keep going.
  const extractOneUrl = async (
    url: string,
    runId?: string, // groups every link of one batch into a single server-side log file
    signal?: AbortSignal, // Stop cancels the request; the server then closes the browser it opened for this link
    jobId?: string, // lets Stop also tell the server directly which link to cancel
  ): Promise<{ tenders: Partial<Tender>[]; skipped?: string; error?: string; note?: string; aborted?: boolean; recheck?: boolean; fatal?: boolean }> => {
    try {
      const res = await fetch("/api/extract-tender-url", {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, country: countryCode, sourceId: urlSourceId, sinceDate: sinceDate || undefined, untilDate: untilDate || undefined, runId, jobId, force: reread || rereadOnceRef.current || undefined }),
      });
      const data = (await res.json().catch(() => null)) as {
        tenders?: Partial<Tender>[];
        errors?: { url: string; error: string }[];
        error?: string;
        skipped?: boolean;
        unchanged?: boolean; // page is byte-identical to the last successful check, see lib/url-state.mjs
        message?: string;
        note?: string;
        fatal?: string; // the AI service refused the server's key: every link would fail the same way
        retryable?: boolean; // the server gave up on a passing problem (slow page, busy site)
        suspectEmpty?: boolean; // came back empty twice with no reason
      } | null;
      if (data?.skipped || data?.unchanged)
        return { tenders: [], skipped: data.message || "nothing new" };
      if (!res.ok || !data?.tenders?.length)
        return {
          tenders: [],
          error: data?.error || data?.errors?.map((e) => e.error).join("; ") || problemText(res.status, undefined, language),
          // worth a second look on its own: a passing problem, an empty answer, or a proxy timeout
          fatal: !!data?.fatal,
          recheck: !!(data?.retryable || data?.suspectEmpty || ([408, 429, 502, 503, 504].includes(res.status) && !data?.errors?.length)),
        };
      return { tenders: data.tenders, note: data.note };
    } catch (err) {
      if (signal?.aborted) return { tenders: [], aborted: true };
      return { tenders: [], error: friendlyError(err, language), recheck: true }; // connection dropped: look again later
    }
  };

  // Save extracted rows in one bulk transaction. Returns the completed rows
  // (with DB ids). No dedupe against what's already on file, every tender
  // found gets saved as its own row, duplicates included; clean-up is manual.
  const saveExtracted = async (raw: Partial<Tender>[]) => {
    const rows = raw.map((t) =>
      completeTender({
        ...t,
        country: t.country || countryCode,
        sourceId: Number(urlSourceId) || 0,
        entityName: t.entityName || (t as { entity?: string }).entity || "",
      }),
    );
    const { results } = await bulkSave(rows);
    rows.forEach((t, i) => { if (results[i]?.id) t.id = Number(results[i].id); });
    const dupes = results.filter((r) => r?.duplicate).length;
    const savedRows = rows.filter((t, i) => t.id && !results[i]?.duplicate);
    return { rows, savedRows, dupes };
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
      if (!res.ok) throw new Error(problemText(res.status, data.error, language));
      results.push(...(Array.isArray(data.results) ? data.results : []));
    }
    return { results };
  };

  // Parse an exported browser bookmarks file into a link queue. Appends onto
  // whatever's already queued (dedup'd) instead of replacing it, so a second
  // file, or the same file re-exported with a few more bookmarks, can be
  // dropped in while a batch is already running.
  const [linkText, setLinkText] = useState("");
  const [pasteNote, setPasteNote] = useState<{ kind: "dupe" | "partial" | "ok"; text: string } | null>(null);
  const [bmDrag, setBmDrag] = useState(false);
  const [bmReading, setBmReading] = useState(false);
  const [bmError, setBmError] = useState<{ title: string; hint?: string } | null>(null); // why the last file could not be imported
  const [recentError, setRecentError] = useState("");
  const [recentFiles, setRecentFiles] = useState<{ id: number; name: string; pinned?: boolean; createdAt: string; links: string[] }[]>([]);
  const togglePin = (f: { id: number; pinned?: boolean }) =>
    fetch(`/api/bookmark-files/${f.id}/pin`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pinned: !f.pinned }) })
      .then(async (r) => { if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || problemText(r.status, undefined, language)); })
      .then(refreshRecentFiles)
      .catch((e) => setRecentError(friendlyError(e, language)));
  const removeRecent = (f: { id: number }) =>
    fetch(`/api/bookmark-files/${f.id}`, { method: "DELETE" })
      .then(async (r) => { if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || problemText(r.status, undefined, language)); })
      .then(refreshRecentFiles)
      .catch((e) => setRecentError(friendlyError(e, language)));
  // A list is already loaded and another file arrives: ask whether to merge or switch to the new file.
  const [pendingAdd, setPendingAdd] = useState<{ name: string; links: string[] } | null>(null);
  const offerLinks = (name: string, raw: string[]) => {
    const links = cleanLinks(raw);
    if (!queue.length || queueRunning) { addLinksToQueue(links, !queueRunning); return; }
    setPendingAdd({ name, links });
  };
  const refreshRecentFiles = () =>
    fetch(`/api/bookmark-files?country=${countryCode}`)
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as { files?: typeof recentFiles; error?: string };
        if (!r.ok) throw new Error(problemText(r.status, d.error, language));
        setRecentError("");
        setRecentFiles(Array.isArray(d.files) ? d.files : []);
      })
      .catch((e) => setRecentError(friendlyError(e, language)));
  useEffect(() => { setRecentFiles([]); refreshRecentFiles(); }, [countryCode]);

  // Plain-language reason for a file that could not be imported (codes come from /api/extract-links).
  const fileProblem = (code: string): { title: string; hint?: string } => {
    const t = (en: string, ar: string) => text(language, en, ar);
    const kinds = t("Load a bookmarks .html, CSV, Excel, Word, PDF or text file.", "حمّل ملف إشارات .html أو CSV أو Excel أو Word أو PDF أو نص.");
    switch (code) {
      case "empty": return { title: t("That file is empty.", "هذا الملف فارغ."), hint: t("Pick a file that has links in it.", "اختر ملفاً يحتوي على روابط.") };
      case "image": return { title: t("That is a picture, not a list of links.", "هذه صورة وليست قائمة روابط."), hint: t("To read tenders from a picture, use the Images tab.", "لقراءة العطاءات من صورة، استخدم تبويب الصور.") };
      case "media": return { title: t("Audio and video files can't hold links to import.", "ملفات الصوت والفيديو لا تحتوي روابط يمكن استيرادها."), hint: kinds };
      case "executable": return { title: t("Programs can't be imported.", "لا يمكن استيراد البرامج."), hint: kinds };
      case "archive": return { title: t("ZIP and RAR archives aren't supported.", "الملفات المضغوطة ZIP وRAR غير مدعومة."), hint: t("Open the archive and load the file inside it.", "افتح الملف المضغوط وحمّل الملف الموجود بداخله.") };
      case "encrypted": return { title: t("That file is password-protected.", "هذا الملف محمي بكلمة مرور."), hint: t("Remove the password, save it, and load it again.", "أزل كلمة المرور واحفظ الملف ثم حمّله مجدداً.") };
      case "corrupt": return { title: t("That file looks damaged and could not be opened.", "يبدو هذا الملف تالفاً ولا يمكن فتحه."), hint: t("Re-save or re-export it from the original program and try again.", "أعد حفظه أو تصديره من البرنامج الأصلي وحاول مجدداً.") };
      case "unsupported": return { title: t("That file type isn't supported.", "نوع هذا الملف غير مدعوم."), hint: kinds };
      case "too_large": return { title: t("That file is too large (over 20 MB).", "حجم الملف كبير جداً (أكثر من 20 ميغابايت)."), hint: t("Split it into smaller files, or paste the links instead.", "قسّمه إلى ملفات أصغر، أو الصق الروابط بدلاً من ذلك.") };
      case "no_links": return { title: t("No web links found in that file.", "لم يتم العثور على روابط في هذا الملف."), hint: t("Links must start with http:// or https://, plain site names like example.com aren't picked up.", "يجب أن تبدأ الروابط بـ http:// أو https://, أسماء المواقع المجردة مثل example.com لا تُقرأ.") };
      default: return { title: t("That file could not be imported.", "تعذر استيراد هذا الملف."), hint: t("Try again, or paste the links instead.", "حاول مجدداً أو الصق الروابط بدلاً من ذلك.") };
    }
  };

  const loadBookmarks = async (file: File) => {
    setUrlError("");
    setUrlNotice("");
    setBmError(null);
    if (file.size > 20 * 1024 * 1024) { setBmError(fileProblem("too_large")); return; }
    if (file.type.startsWith("image/")) { setBmError(fileProblem("image")); return; }
    if (file.type.startsWith("video/") || file.type.startsWith("audio/")) { setBmError(fileProblem("media")); return; }
    if (file.size === 0) { setBmError(fileProblem("empty")); return; }
    let found: string[];
    if (/\.html?$/i.test(file.name) || file.type === "text/html") {
      // a browser bookmarks export, read right here
      const doc = new DOMParser().parseFromString(await file.text(), "text/html");
      found = Array.from(
        new Set(
          Array.from(doc.querySelectorAll("a[href]"))
            .map((a) => a.getAttribute("href") || "")
            .filter((h) => /^https?:\/\//i.test(h)),
        ),
      );
    } else {
      // CSV, Excel, Word, PDF, text…, the server pulls the links out
      setBmReading(true);
      try {
        const body = new FormData();
        body.append("file", file);
        const res = await fetch("/api/extract-links", { method: "POST", body });
        const d = (await res.json().catch(() => ({}))) as { links?: string[]; error?: string; code?: string };
        if (!res.ok) {
          setBmError(d.code ? fileProblem(d.code) : { title: text(language, "Could not read that file.", "تعذرت قراءة هذا الملف."), hint: problemText(res.status, d.error, language) });
          return;
        }
        found = d.links ?? [];
      } catch {
        setBmError({ title: text(language, "Could not reach the server.", "تعذر الاتصال بالخادم."), hint: text(language, "Check your connection and try again.", "تحقق من اتصالك وحاول مجدداً.") });
        return;
      } finally {
        setBmReading(false);
      }
    }
    if (!found.length) {
      setBmError(fileProblem("no_links"));
      return;
    }
    found = cleanLinks(found);
    if (!found.length) {
      setBmError(fileProblem("no_links"));
      return;
    }
    // Remember it (shared, last 10) so anyone can pick it again from "Recent files".
    if (canWrite) {
      fetch("/api/bookmark-files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: file.name, country: countryCode, links: found }),
      }).then(refreshRecentFiles).catch(() => {});
    }
    offerLinks(file.name, found);
  };

  // Append links to the queue (dedupe'd). Used by the bookmarks file,
  // the "Recent files" picker, the paste box and the single-link "Add to list".
  // `replace` swaps the whole list for these links (picking a recent file) instead of appending.
  // Returns how many links were really added and how many were already in the list.
  const addLinksToQueue = (rawFound: string[], replace = false): { added: number; dupes: number } => {
    const found = cleanLinks(rawFound);
    setUrlError("");
    setUrlNotice("");
    if (!found.length) {
      setUrlError(text(language, "No web links found.", "لم يتم العثور على روابط."));
      return { added: 0, dupes: 0 };
    }
    if (replace) {
      if (queueRunning) { setUrlNotice(text(language, "Stop the current run before switching lists.", "أوقف التشغيل الحالي قبل تبديل القائمة.")); return { added: 0, dupes: 0 }; }
      setQueue([]);
    }
    const existing = new Set((replace ? [] : queue).map((it) => it.url));
    const added = found.filter((u) => !existing.has(u));
    if (!added.length) {
      setUrlNotice(text(language, "Those links are already in the queue.", "هذه الروابط موجودة بالفعل في القائمة."));
      return { added: 0, dupes: found.length };
    }
    setQueue((q) => [...(replace ? [] : q), ...added.map((url) => ({ url, status: "pending" as const, found: 0 }))]);
    // new links arrive ticked, so the button's count simply grows.
    // Look up which of these were already checked before (any earlier run -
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
    return { added: added.length, dupes: found.length - added.length };
  };

  // Check just this one link, whatever its state, the quick way to test a single portal.
  const runOnly = (idx: number) => {
    if (queueRunning) return;
    const next = queue.map((it, i) => (i === idx ? { ...it, status: "pending" as const, selected: true } : it));
    setQueue(next);
    rereadOnceRef.current = true; // checking ONE link on purpose: read it again even if the page looks unchanged
    runQueue(next, [idx]).finally(() => { rereadOnceRef.current = false; });
  };

  // Work through every TICKED link. Each is saved to the DB as soon as it's
  // extracted, so Stop, a crash or a reload loses at most the one link that was
  // mid-flight. Finished links un-tick themselves, so running again continues
  // with what is left. `q`/`only` let "Check only this" / "Re-run failed" run an
  // updated snapshot of just those links.
  const runQueue = async (q: QueueItem[] = queue, only?: number[]) => {
    if (queueRunning) return;
    const batch = only ?? q.map((it, i) => (it.selected !== false && it.status !== "running" ? i : -1)).filter((i) => i >= 0);
    if (!batch.length) return;

    setQueueRunning(true);
    followRef.current = true;
    queueStopRef.current = false;
    setUrlError("");
    setUrlNotice("");
    const runStartedAt = Date.now();
    const runId = `${countryCode}-${new Date(runStartedAt).toISOString().replace(/[:.]/g, "-")}`;
    let savedCount = 0;
    let failed = 0;
    let noNew = 0;
    let dupCount = 0;
    const savedIds: number[] = [];
    let stopped = false;
    let fatalMessage = ""; // set when the whole run must stop (AI key rejected)
    setRunProgress({ done: 0, total: batch.length });
    const inRun = new Set(batch);
    setQueue((cur) => cur.map((it, i) => (inRun.has(i) ? { ...it, status: "pending", found: 0, durationMs: undefined, note: undefined } : it)));

    // Check ONE link and record the outcome. `again` marks the second look at a link that failed for a passing reason
    // or came back empty. Returns true when that link should get a second look.
    const outcomes = new Map<number, RunLogEntry>(); // latest result per link, so a second look replaces the first
    const processLink = async (idx: number, again: boolean): Promise<boolean | "stopped"> => {
      const item = q[idx];
      const itemStart = Date.now();
      // running again: wipe the last result (count, time, reason) so it reads like a fresh link with the spinner on
      setQueue((q) => q.map((it, j) => (j === idx ? { ...it, status: "running", found: 0, durationMs: undefined, note: again ? text(language, "Double-checking this link on its own", "إعادة فحص هذا الرابط منفرداً") : undefined } : it)));
      const ac = new AbortController();
      abortRef.current.add(ac);
      const jobId = (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
      jobRef.current.add(jobId);
      if (queueStopRef.current) ac.abort(); // Stop landed between the check above and now
      const out = await extractOneUrl(item.url, runId, ac.signal, jobId);
      abortRef.current.delete(ac);
      jobRef.current.delete(jobId);
      const durationMs = Date.now() - itemStart;
      if (out.fatal && !fatalMessage) {
        // Every link would fail the same way (e.g. the AI key is rejected): stop the run now instead of failing them all one by one.
        fatalMessage = out.error || "";
        queueStopRef.current = true;
        abortRef.current.forEach((c) => c.abort());
      }
      if (out.aborted) {
        // Stopped mid-link: put it back in the list exactly as it was so it can simply be run again.
        setQueue((q) => q.map((it, j) => (j === idx ? item : it)));
        return "stopped";
      }
      let next: QueueItem;
      let tendersSaved = 0;
      // No dedupe against what's already on file, every tender this link
      // yields gets saved as its own row.
      if (out.skipped) {
        next = { ...item, status: "skipped", found: 0, note: out.skipped, durationMs, selected: false };
      } else if (out.error) {
        next = { ...item, status: "failed", found: 0, note: out.error, durationMs };
      } else if (out.tenders.length) {
        const { savedRows, dupes } = await saveExtracted(out.tenders);
        savedCount += savedRows.length;
        dupCount += dupes;
        tendersSaved = savedRows.length;
        savedRows.forEach((r) => savedIds.push(r.id));
        next = { ...item, status: "done", found: out.tenders.length, durationMs, note: out.note, selected: false };
      } else {
        next = { ...item, status: "done", found: 0, durationMs, selected: false };
      }
      setQueue((q) => q.map((it, j) => (j === idx ? next : it)));
      outcomes.set(idx, { url: item.url, status: next.status, reason: next.note || "", tendersFound: next.found, tendersSaved: tendersSaved + (outcomes.get(idx)?.tendersSaved ?? 0), durationMs });
      return !!out.recheck && next.status === "failed";
    };

    // Pass 1: several links at once. The server decides how many really run together, and this side backs off by itself:
    // two links in a row failing for a passing reason (busy site, slow machine) lowers the number for the rest of the run.
    // ask for the admin's current number right now, so a change made a minute ago is used by this run
    let limit = serverMaxLinks;
    let socialLimit = serverMaxSocial;
    try {
      const r = await fetch("/api/settings");
      if (r.ok) {
        const v = (await r.json()) as { maxParallelLinks?: number; maxSocialLinks?: number };
        limit = Number(v.maxParallelLinks) || limit; setServerMaxLinks(limit);
        socialLimit = Number(v.maxSocialLinks) || socialLimit; setServerMaxSocial(socialLimit);
      }
    } catch { /* keep the numbers we already have */ }
    let allowed = Math.max(1, Math.min(limit, batch.length));
    let strain = 0;
    let slowedTo = 0;
    const recheck: number[] = [];
    // Facebook / Instagram links share one signed-in account, so no more than the admin's number of them (Settings) are in flight
    // together; while those run, the other workers take ordinary links (nothing sits waiting inside a request, where the web
    // server would cut it off).
    const waiting = [...batch];
    let socialInFlight = 0;
    const takeNext = (): number | null | "wait" => {
      if (!waiting.length) return null;
      const k = waiting.findIndex((i) => !(socialInFlight >= socialLimit && isSocialLink(q[i].url)));
      if (k < 0) return "wait";
      const [i] = waiting.splice(k, 1);
      if (isSocialLink(q[i].url)) socialInFlight++;
      return i;
    };
    const worker = async (id: number) => {
      while (true) {
        if (queueStopRef.current) { stopped = true; return; }
        if (id >= allowed) return; // this worker was stood down after the run slowed
        const got = takeNext();
        if (got === null) return;
        if (got === "wait") { await new Promise((r) => setTimeout(r, 400)); continue; }
        const social = isSocialLink(q[got].url);
        let r: boolean | "stopped";
        try { r = await processLink(got, false); } finally { if (social) socialInFlight--; }
        if (r === "stopped") { stopped = true; return; }
        if (r) {
          recheck.push(got); // not finished yet: it gets a second look, and counts as done after that
          if (++strain >= 2 && allowed > 1) { allowed--; slowedTo = allowed; strain = 0; }
        } else {
          strain = 0;
          setRunProgress((p) => (p ? { ...p, done: p.done + 1 } : p));
        }
      }
    };
    let crashed = false;
    try {
      await Promise.all(Array.from({ length: allowed }, (_, id) => worker(id)));
    } catch (err) {
      crashed = true; // keep going to the clean-up below so the page is not left "running" forever
      console.error("Link run stopped unexpectedly:", err);
      queueStopRef.current = true;
      stopped = true;
    }

    // Pass 2: anything flagged is looked at again ONE at a time, now that the load is gone. A second look that finds
    // tenders replaces the earlier "failed" result.
    const second = recheck;
    if (!stopped && !crashed && second.length) {
      setRunProgress((p) => (p ? { ...p, second: true } : p));
      for (const idx of second) {
        if (queueStopRef.current) { stopped = true; break; }
        const r = await processLink(idx, true);
        if (r === "stopped") { stopped = true; break; }
        setRunProgress((p) => (p ? { ...p, done: p.done + 1 } : p));
      }
    }
    const logEntries: RunLogEntry[] = batch.map((i) => outcomes.get(i)).filter((e): e is RunLogEntry => !!e);
    failed = logEntries.filter((e) => e.status === "failed").length;
    noNew = logEntries.filter((e) => e.status === "skipped").length;
    setQueueRunning(false);
    setStopping(false);
    abortRef.current.clear();
    jobRef.current.clear();
    setRunProgress(null);
    if (fatalMessage) void askAlert(`${text(language, "The run was stopped because every link would fail the same way:", "تم إيقاف التشغيل لأن كل الروابط ستفشل بالطريقة نفسها:")}\n\n${fatalMessage}`);
    // anything still showing "running" after an unexpected stop goes back to waiting
    if (crashed) {
      setQueue((cur) => cur.map((it) => (it.status === "running" ? { ...it, status: "pending" } : it)));
      void askAlert(text(language, "The run stopped unexpectedly. Links that were not finished are back in the list. Press Check to continue.", "توقف التشغيل بشكل غير متوقع. الروابط غير المكتملة عادت إلى القائمة. اضغط فحص للمتابعة."));
    }
    const totalMs = Date.now() - runStartedAt;
    setLastRun({ totalMs, entries: logEntries, savedCount, failed, noNew, stopped, slowedTo: slowedTo || undefined, rechecked: second.length || undefined });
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

    if (savedCount) {
      const fresh = (await (await fetch(tendersUrl)).json()) as Tender[];
      setTenders(keepDirty(fresh.map(completeTender)));
    }
    const entries: RunReportEntry[] = logEntries.map((e) => ({
      label: e.url,
      status: e.status === "failed" ? "failed" : e.status === "skipped" ? "skipped" : "done",
      reason: e.reason,
      found: e.tendersFound,
      saved: e.tendersSaved,
      durationMs: e.durationMs,
    }));
    setReport({ via: "batch", added: savedCount, checked: logEntries.length, noNew, failed, duplicates: dupCount, durationMs: totalMs, stopped, ids: savedIds, entries });
  };

  // Full detail of the most recently finished batch, feeds the "Download log"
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
  // Stop right away: cancel the link in flight (the server shuts its browser down) and don't start another.
  const stopQueue = () => {
    queueStopRef.current = true;
    setStopping(true);
    abortRef.current.forEach((c) => c.abort());
    // Belt and braces: a proxy in front of the server may not pass on the closed connection, so say it out loud too.
    jobRef.current.forEach((jobId) => {
      fetch("/api/extract-tender-url/cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jobId }), keepalive: true }).catch(() => {});
    });
  };

  // Put the ticked failed links back to pending (keeping their last error until the
  // new result replaces it) and run just those.
  const rerunFailed = () => {
    const idx = queue.map((it, i) => (it.status === "failed" ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) return;
    const next = queue.map((it, i) => (idx.includes(i) ? { ...it, status: "pending" as const, selected: true } : it));
    setQueue(next);
    runQueue(next, idx);
  };
  // Tick / un-tick exactly the given rows (the ones currently shown by the filter).
  const setTicked = (rows: number[], on: boolean) =>
    setQueue((q) => q.map((it, i) => (rows.includes(i) ? { ...it, selected: on } : it)));

  // This queue runs in the browser tab, not on the server, a reload or closed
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
    // Quote every cell; also neutralise spreadsheet formula injection, a scraped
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

  // ── Review list: every pending tender is editable in place ──────────────────
  const tendersRef = useRef(tenders);
  tendersRef.current = tenders;
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saveDirty = async () => {
    for (const id of Array.from(dirtyRef.current)) {
      const t = tendersRef.current.find((x) => x.id === id);
      if (!t) { dirtyRef.current.delete(id); continue; }
      dirtyRef.current.delete(id); // edits made while this request is in flight re-mark it
      try {
        const res = await fetch("/api/tenders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(t) });
        if (!res.ok) throw new Error(problemText(res.status, undefined, language));
      } catch (err) {
        console.error("Autosave failed:", err);
        dirtyRef.current.add(id); // retried on the next edit / publish
      }
    }
  };
  const patchReview = (id: number, patch: Partial<Tender>) => {
    setTenders((cur) => cur.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    // an approved tender being edited stays local until it is sent for approval again
    if (tendersRef.current.find((t) => t.id === id)?.reviewState === "Approved") { localEditRef.current.add(id); return; }
    dirtyRef.current.add(id);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(saveDirty, 800);
  };
  const editReview = (id: number, field: string, value: string | string[]) => {
    const numeric = ["entityId", "sourceId", "adTypeId"].includes(field);
    const v = Array.isArray(value) ? value : numeric ? Number(value) || 0 : value;
    const patch: Record<string, unknown> = { [field]: v };
    if (field === "sourceId") patch.sourceName = sourceLabel(v as number);
    if (field === "adTypeId") patch.noticeType = adTypes.find((a) => a.id === v)?.name_ar ?? "";
    // no deadline yet: a week after the publish date
    if (field === "publishDate" && !String(tendersRef.current.find((t) => t.id === id)?.deadline || "").trim()) patch.deadline = weekAfter(String(v));
    patchReview(id, patch as Partial<Tender>);
  };
  const NO_PRICE = "999999999"; // stored when a tender is published without a price
  const [rvPage, setRvPage] = useState(0);
  const [rvDupOnly, setRvDupOnly] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const reloadList = async () => {
    setRefreshing(true);
    const started = Date.now();
    await refreshTenders();
    // keep the spinner visible long enough to be seen on a fast reply
    setTimeout(() => setRefreshing(false), Math.max(0, 600 - (Date.now() - started)));
  };
  const [rvSize, setRvSize] = useState(10);
  const [rvSizeText, setRvSizeText] = useState("10"); // what is typed; rvSize is the last valid number
  const [publishingIds, setPublishingIds] = useState<Set<number>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  // Publish one tender. Returns an error message, or "" on success.
  const publishOne = async (id: number): Promise<string> => {
    const t = tendersRef.current.find((x) => x.id === id);
    if (!t || reviewMissing(t).length) return text(language, "Fields are missing", "هناك حقول ناقصة");
    setPublishingIds((s) => new Set(s).add(id));
    try {
      dirtyRef.current.delete(id);
      localEditRef.current.delete(id);
      const approved: Tender = { ...t, reviewState: "Approved", tenderPrice: t.tenderPrice.trim() ? t.tenderPrice : NO_PRICE };
      const res = await fetch("/api/tenders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(approved) });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || problemText(res.status, undefined, language));
      await fetch("/api/approve-tender", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...approved, approvedAt: new Date().toISOString() }) }).catch(() => undefined);
      setTenders((cur) => cur.map((x) => (x.id === id ? approved : x)));
      return "";
    } catch (err) {
      return friendlyError(err, language);
    } finally {
      setPublishingIds((s) => { const n = new Set(s); n.delete(id); return n; });
    }
  };
  const publishCard = async (id: number) => {
    const err = await publishOne(id);
    if (err) void askAlert(`${text(language, "Could not publish this tender", "تعذر نشر هذا العطاء")}: ${err}`);
    return !err;
  };
  // Selection is always limited to what the list currently shows.
  const pickedTenders = () => rvShown.filter((t) => selectedIds.has(t.id));
  const publishPicked = async () => {
    const picked = pickedTenders();
    const ids = picked.filter((t) => !reviewMissing(t).length).map((t) => t.id);
    if (!ids.length) { void askAlert(text(language, "None of the selected tenders is complete yet.", "لا يوجد عطاء مكتمل بين المحددة.")); return; }
    const skipped = picked.length - ids.length;
    if (!(await askConfirm(text(language, `Publish ${ids.length} selected tender(s)?${skipped ? ` ${skipped} incomplete will be skipped.` : ""}`, `نشر ${ids.length} عطاء محدد؟${skipped ? ` سيتم تخطي ${skipped} غير مكتمل.` : ""}`)))) return;
    setBulkBusy(true);
    let failed = 0;
    for (const id of ids) {
      if (await publishOne(id)) failed++;
      else setSelectedIds((s) => { const n = new Set(s); n.delete(id); return n; });
    }
    setBulkBusy(false);
    if (failed) void askAlert(text(language, `${failed} could not be published.`, `تعذر نشر ${failed}.`));
  };
  const deleteTenders = async (ids: number[]) => {
    if (!ids.length) return;
    if (ids.length === 1) {
      if (!(await askConfirm(text(language, "Delete this tender? This can't be undone.", "حذف هذا العطاء؟ لا يمكن التراجع.")))) return;
    } else {
      // many at once: the user has to type the word, so a stray click can't wipe the list
      const ok = await askTyped(text(language, `This permanently deletes ${ids.length} tenders and can't be undone.
Type DELETE to confirm.`, `سيتم حذف ${ids.length} عطاء نهائياً ولا يمكن التراجع.
اكتب DELETE للتأكيد.`), "DELETE");
      if (!ok) return;
    }
    const problem = await bulkDelete(ids);
    if (!problem) {
      ids.forEach((id) => dirtyRef.current.delete(id));
      setSelectedIds((s) => { const n = new Set(s); ids.forEach((id) => n.delete(id)); return n; });
    }
    await refreshTenders(); // also shows what was deleted if it stopped part-way
    if (problem) void askAlert(`${text(language, "The tenders could not be deleted.", "تعذر حذف العطاءات.")} ${problem}`);
  };
  // Same tender number + entity, or the same title, as another tender on file.
  const dupIds = useMemo(() => {
    const seen = new Map<string, number[]>();
    for (const t of tenders) {
      if (t.country !== countryCode) continue;
      const keys = [t.tndrNameEn, t.tndrNameAr].map((n) => n.trim().toLowerCase()).filter(Boolean);
      if (t.tenderNumber.trim() && t.entityName.trim()) keys.push(`${t.tenderNumber.trim()}|${t.entityName.trim()}`.toLowerCase());
      for (const k of new Set(keys)) seen.set(k, [...(seen.get(k) ?? []), t.id]);
    }
    const out = new Set<number>();
    seen.forEach((ids) => { if (ids.length > 1) ids.forEach((i) => out.add(i)); });
    return out;
  }, [tenders, countryCode]);
  // What the review list shows: the filtered list, or only duplicates (grouped so twins sit together).
  const rvShown = useMemo(
    () => rvDupOnly
      ? tabTenders.filter((t) => dupIds.has(t.id)).sort((a, b) => (a.tndrNameEn || a.tndrNameAr).toLowerCase().localeCompare((b.tndrNameEn || b.tndrNameAr).toLowerCase()))
      : tabTenders,
    [rvDupOnly, tabTenders, dupIds],
  );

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
        throw new Error(problemText(res.status, body.error, language));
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
      const detail = friendlyError(err, language);
      void askAlert(
        `${text(language, "Could not publish this tender", "تعذر نشر هذا العطاء")}: ${detail}`,
      );
    }
  };

  // Fields the downstream ML feed needs. "N/A" (set via a waive button) counts
  // as filled on purpose. Returns the still-empty ones.
  const missingFieldsFor = reviewMissing;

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
        if (!res.ok || !body.text) throw new Error(problemText(res.status, body.error, language));
        updateTender(selected.id, field as string, body.text);
      }
    } catch (err) {
      void askAlert(
        `${text(language, "Translation failed", "فشلت الترجمة")}: ${
          friendlyError(err, language)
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
        if (!res.ok || !data.url) throw new Error(problemText(res.status, data.error, language));
        urls.push(data.url);
      }
      updateTender(selected.id, "attachmentUrls", [...(selected.attachmentUrls ?? []), ...urls]);
    } catch (err) {
      setAttachError(friendlyError(err, language, "Upload failed", "فشل الرفع"));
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

  useEffect(() => { setRowOpen(false); }, [ingestMode, countryCode]);

  // Keep the link that is being checked in view (centered), so progress can be followed without scrolling.
  useEffect(() => {
    if (!queueRunning || !followRef.current) return;
    const ul = listRef.current;
    const li = ul?.querySelector<HTMLElement>("li.bm-running");
    if (!ul || !li) return;
    ul.scrollTo({ top: li.offsetTop - ul.clientHeight / 2 + li.clientHeight / 2, behavior: "smooth" });
  }, [queue, queueRunning]);

  // Bring a freshly expanded row into view.
  useEffect(() => {
    if (rowOpen) document.getElementById(`tender-row-${selected.id}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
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

  return (
    <div
      className={`app-shell ${files.length ? "has-upload" : ""}`}
      dir={language === "ar" ? "rtl" : "ltr"}
    >
      <header className="topbar">
        <div className="logo" role="button" tabIndex={0} title={text(language, "Home", "الرئيسية")} onClick={() => setIngestMode("home")} onKeyDown={(e) => { if (e.key === "Enter") setIngestMode("home"); }}>
          <img
            className="logo-mark"
            src="/ti-mark.png"
            alt=""
            onError={(e) => { e.currentTarget.style.display = "none"; }}
          />
          <strong>{brandName}</strong>
          <span className="beta-badge" title={text(language, "Pre-launch build, expect rough edges", "نسخة ما قبل الإطلاق، قد تظهر بعض المشاكل")}>
            {text(language, "BETA", "تجريبي")} <span className="beta-version">v{pkg.version}</span>
          </span>
        </div>
        <nav className="topbar-nav">
          <button
            className={ingestMode === "home" ? "active" : ""}
            onClick={() => setIngestMode("home")}
          >
            <House size={15} /> {text(language, "Home", "الرئيسية")}
          </button>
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
            <Globe2 size={15} /> {text(language, "Links", "الروابط")}
          </button>
          <button
            className={ingestMode === "review" ? "active" : ""}
            onClick={() => setIngestMode("review")}
          >
            <Edit3 size={15} /> {text(language, "Review", "المراجعة")}
            {reviewCount > 0 && <span className="nav-badge nav-badge--review">{reviewCount}</span>}
          </button>
          <button
            className={ingestMode === "approved" ? "active" : ""}
            onClick={() => setIngestMode("approved")}
          >
            <CheckCircle2 size={15} /> {text(language, "Approved", "معتمد")}
            {approvedCount > 0 && <span className="nav-badge">{approvedCount}</span>}
          </button>
          {/* Scheduled tab hidden for now, backend/watchlists still run, just no nav entry. */}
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
            onOpenSettings={() => setIngestMode("settings")}
            onSignOut={signOut}
          />
        </div>
      </header>

      <div className="page-layout">
        <main className="main-content">
          {ingestMode === "home" ? (
            <HomePage
              language={language}
              username={username}
              countryName={language === "ar" ? activeCountry.arabicName : activeCountry.name}
              flag={activeCountry.flag}
              stats={homeStats}
              onGo={setIngestMode}
            />
          ) : ingestMode === "scheduled" ? (
            <Scheduled language={language} country={countryCode} />
          ) : ingestMode === "usage" ? (
            <Usage language={language} />
          ) : ingestMode === "users" ? (
            <Users language={language} />
          ) : ingestMode === "settings" ? (
            <Settings language={language} onSaved={(v) => { setServerMaxLinks(v.maxParallelLinks); setServerMaxSocial(v.maxSocialLinks); }} />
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
            <section className="hero hero--compact">
              <div>
                <p className="eyebrow">
                  {activeCountry.flag} {activeCountry.name}
                </p>
                <h1>{brandName} {text(language, "Database", "قاعدة البيانات")}</h1>
                <p>
                  {ingestMode === "url"
                    ? text(language, "Extract tenders straight from portal links.", "استخرج العطاءات مباشرة من روابط البوابات.")
                    : ingestMode === "images"
                      ? text(language, "Upload images to extract tenders automatically.", "ارفع الصور لاستخراج العطاءات تلقائياً.")
                      : ingestMode === "review"
                        ? text(language, "Check each tender, fix anything missing, then publish.", "راجع كل عطاء، أكمل أي نقص، ثم انشره.")
                        : text(language, "Published tenders.", "العطاءات المنشورة.")}
                </p>
              </div>
            </section>

            {ingestMode === "url" && (
              <section className="upload-center url-center">
                <div>
                  <h2>{text(language, "Check links for new tenders", "فحص الروابط بحثاً عن عطاءات جديدة")}</h2>
                  <p>
                    {text(
                      language,
                      "Add links, pick dates, press Check, everything found goes to the Review tab.",
                      "أضف الروابط، اختر التواريخ، ثم اضغط فحص، كل ما يُعثر عليه ينتقل إلى تبويب المراجعة.",
                    )}
                  </p>
                </div>

                <div className="step-card step-card--add">
                  <div className="step-title">
                    <span className="step-no">1</span>
                    <strong>{text(language, "Add your links", "أضف الروابط")}</strong>
                    <small>{text(language, "Load a bookmarks file, then choose which dates to keep", "حمّل ملف إشارات مرجعية ثم اختر التواريخ التي تريدها")}</small>
                  </div>
                  <div className="bm-top">
                  <div className="bm-batch bm-batch--primary">
                  <label
                    className={`bm-drop${bmDrag ? " dragging" : ""}`}
                    onDragOver={(e) => { e.preventDefault(); setBmDrag(true); }}
                    onDragLeave={() => setBmDrag(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setBmDrag(false);
                      const f = e.dataTransfer.files?.[0];
                      if (f) loadBookmarks(f);
                    }}
                  >
                    <input
                      type="file"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) loadBookmarks(f);
                        e.target.value = "";
                      }}
                    />
                    {bmReading ? <Loader size={26} className="spin" /> : <FileText size={26} />}
                    <span className="bm-drop-text">
                      <strong>{bmReading ? text(language, "Reading the file…", "جارٍ قراءة الملف…") : text(language, "Load a file with your links", "حمّل ملفاً يحتوي روابطك")}</strong>
                      <small>{text(language, "Bookmarks .html, CSV, Excel, Word, PDF or text, drop it here, or click to choose", "إشارات مرجعية .html أو CSV أو Excel أو Word أو PDF أو نص، أفلته هنا أو انقر للاختيار")}</small>
                    </span>
                  </label>
                  {bmError && (
                    <div className="bm-error" role="alert">
                      <AlertCircle size={18} />
                      <div>
                        <strong>{bmError.title}</strong>
                        {bmError.hint && <span>{bmError.hint}</span>}
                      </div>
                      <button type="button" onClick={() => setBmError(null)} aria-label={text(language, "Dismiss", "إغلاق")}><X size={14} /></button>
                    </div>
                  )}
                  <div className="bm-paste-wrap">
                  <div className="bm-paste">
                    <textarea
                      dir="ltr"
                      rows={2}
                      placeholder={text(language, "Paste one or many links (new line, space or comma separated)", "الصق رابطاً أو عدة روابط (سطر جديد أو مسافة أو فاصلة)")}
                      value={linkText}
                      onChange={(e) => { setLinkText(e.target.value); setPasteNote(null); }}
                    />
                    <button
                      type="button"
                      className="primary-button"
                      disabled={!extractLinks(linkText).length}
                      onClick={() => {
                        const links = extractLinks(linkText);
                        const { added, dupes } = addLinksToQueue(links);
                        if (!added && dupes) {
                          // keep the text in the box so it is clear which link(s) were refused
                          setPasteNote({
                            kind: "dupe",
                            text: links.length === 1
                              ? text(language, "This link is already in your list. It was not added again.", "هذا الرابط موجود بالفعل في قائمتك ولم تتم إضافته مرة أخرى.")
                              : text(language, `All ${links.length} links are already in your list. Nothing was added.`, `كل الروابط (${links.length}) موجودة بالفعل في قائمتك. لم تتم إضافة أي شيء.`),
                          });
                          return;
                        }
                        setLinkText("");
                        setPasteNote(dupes ? {
                          kind: "partial",
                          text: text(language, `Added ${added} new link${added === 1 ? "" : "s"}. ${dupes} ${dupes === 1 ? "was" : "were"} already in your list and skipped.`, `تمت إضافة ${added} رابط جديد. ${dupes} كانت موجودة بالفعل وتم تخطيها.`),
                        } : null);
                      }}
                    >
                      {text(language, "Add to list", "إضافة إلى القائمة")}
                    </button>
                  </div>
                  {pasteNote && (
                    <p className={`bm-paste-note ${pasteNote.kind}`} role="status">
                      <AlertCircle size={15} /> {pasteNote.text}
                    </p>
                  )}
                  </div>
                  <div className="bm-filerow">
                    <span className="bm-recent-label"><History size={13} /> {text(language, "Recent files", "الملفات الأخيرة")}</span>
                    {recentError ? (
                      <span className="bm-recent-empty bm-recent-empty--err">
                        <AlertCircle size={12} /> {text(language, "Could not load", "تعذر التحميل")}: {recentError}{" "}
                        <button type="button" className="bm-log-link" onClick={refreshRecentFiles}>{text(language, "Retry", "إعادة")}</button>
                      </span>
                    ) : recentFiles.length === 0 ? (
                      <span className="bm-recent-empty">{text(language, "none yet, files you load are kept here for everyone", "لا يوجد بعد، الملفات التي تحمّلها تُحفظ هنا للجميع")}</span>
                    ) : (
                      <div className="bm-recent-list">
                        {recentFiles.map((f) => (
                          <div key={f.id} className={`bm-file-wrap${f.pinned ? " pinned" : ""}`}>
                            <button
                              type="button"
                              className="bm-file"
                              title={`${f.name}, ${f.links.length} ${text(language, "links", "روابط")}, ${text(language, "click to switch the list to this file", "انقر لتبديل القائمة إلى هذا الملف")}`}
                              onClick={() => offerLinks(f.name, f.links)}
                            >
                              <FileText size={16} />
                              <span className="bm-file-name">{f.name}</span>
                              <span className="bm-file-meta">
                                {f.links.length} {text(language, "links", "روابط")} · {new Date(f.createdAt).toLocaleDateString()}
                              </span>
                            </button>
                            <button
                              type="button"
                              className="bm-pin"
                              disabled={!canWrite}
                              aria-pressed={!!f.pinned}
                              title={f.pinned ? text(language, "Unpin, it can be pushed out by newer files", "إلغاء التثبيت، قد تحل محله ملفات أحدث") : text(language, "Pin, keep this file here", "تثبيت، إبقاء هذا الملف هنا")}
                              onClick={() => togglePin(f)}
                            >
                              <Pin size={13} />
                            </button>
                            <button
                              type="button"
                              className="bm-pin bm-recent-rm"
                              disabled={!canWrite}
                              title={text(language, "Remove from recent files", "إزالة من الملفات الأخيرة")}
                              onClick={() => removeRecent(f)}
                            >
                              <X size={13} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  </div>
                  <div className={`bm-dates${sinceDate || untilDate ? " on" : ""}`}>
                    <div className="bm-dates-head">
                      <CalendarDays size={15} />
                      <strong>{text(language, "From which day until now?", "من أي يوم حتى الآن؟")}</strong>
                      <small>{text(language, "optional", "اختياري")}</small>
                    </div>
                    <DatePicker
                      language={language}
                      className="bm-day"
                      value={sinceDate}
                      max={dayISO(0)}
                      placeholder={text(language, "Pick the start day", "اختر يوم البداية")}
                      format={(d) => text(language, `From ${d} until now`, `من ${d} حتى الآن`)}
                      onChange={(d) => { setSinceDate(d); setUntilDate(""); }}
                    />
                    <p className="bm-dates-hint">
                      {sinceDate
                        ? text(language, "Only tenders published from this day until today are kept.", "يُحتفظ فقط بالعطاءات المنشورة من هذا اليوم حتى اليوم.")
                        : text(language, "No date filter, every tender found is kept.", "بلا تصفية بالتاريخ، يُحتفظ بكل عطاء يتم العثور عليه.")}
                    </p>
                  </div>
                  </div>
                  {!searchEngineSource && (
                    <div className="center-source">
                      <span>tender_source</span>
                      {sourceField({
                        value: Number(urlSourcePick) || 0,
                        label: sourceLabel(Number(urlSourcePick) || 0),
                        region: countryCode,
                        chosen: (id) => setUrlSourcePick(id ? String(id) : ""),
                      })}
                      <small className="step-hint">{text(language, "Optional, no “Search Engine” source exists for this country. You can set the source later in Review.", "اختياري، لا يوجد مصدر «محركات البحث» لهذه الدولة. يمكنك تحديد المصدر لاحقاً في المراجعة.")}</small>
                    </div>
                  )}
                </div>

                <div className="step-card step-card--run">
                  <div className="step-title">
                    <span className="step-no">2</span>
                    <strong>{text(language, "Check", "فحص")}</strong>
                    <small>{text(language, "Untick any link you want to skip", "ألغِ تحديد أي رابط تريد تخطيه")}</small>
                  </div>
                  {queue.length === 0 && (
                    <p className="step-empty">{text(language, "Your links will appear here once you add them in step 1.", "ستظهر روابطك هنا بعد إضافتها في الخطوة ١.")}</p>
                  )}
                  {queueRunning && runProgress && (
                    <>
                      <div className="run-progress working" role="progressbar" aria-valuenow={runProgress.done} aria-valuemax={runProgress.total}>
                        <span style={{ width: `${Math.round((runProgress.done / Math.max(1, runProgress.total)) * 100)}%` }} />
                        <b>{runProgress.done}/{runProgress.total}</b>
                      </div>
                      <p className="run-progress-note">
                        {runProgress.second
                          ? text(language, "Double-checking the links that had a problem, one at a time. This is the last step.", "إعادة فحص الروابط التي واجهت مشكلة، واحداً واحداً. هذه الخطوة الأخيرة.")
                          : text(language, `${queue.filter((it) => it.status === "running").length} being read right now. A link only counts as done when it has finished.`, `${queue.filter((it) => it.status === "running").length} قيد القراءة الآن. لا يُحتسب الرابط إلا بعد انتهائه.`)}
                      </p>
                    </>
                  )}
                  {queue.length > 0 && (() => {
                    const tickedIdx = queue.map((it, i) => (it.selected !== false && it.status !== "running" ? i : -1)).filter((i) => i >= 0);
                    const count = (f: (it: QueueItem) => boolean) => queue.filter(f).length;
                    const failedCount = count((it) => it.status === "failed");
                    const filters: { key: typeof queueFilter; en: string; ar: string; n: number }[] = [
                      { key: "all", en: "All", ar: "الكل", n: queue.length },
                      { key: "pending", en: "Not checked", ar: "لم تُفحص", n: count((it) => it.status === "pending" || it.status === "running") },
                      { key: "done", en: "Found", ar: "تم", n: count((it) => it.status === "done") },
                      { key: "skipped", en: "Nothing new", ar: "بلا جديد", n: count((it) => it.status === "skipped") },
                      { key: "failed", en: "Failed", ar: "فشل", n: failedCount },
                    ];
                    const needle = queueSearch.trim().toLowerCase();
                    const shown = queue
                      .map((_, i) => i)
                      .filter((i) => {
                        const it = queue[i];
                        const st = it.status === "running" ? "pending" : it.status;
                        return (queueFilter === "all" || st === queueFilter) && (!needle || it.url.toLowerCase().includes(needle));
                      });
                    const shownTicked = shown.filter((i) => queue[i].selected !== false).length;
                    const splitUrl = (u: string) => {
                      try { const x = new URL(u); return { host: x.host.replace(/^www\./, ""), rest: (x.pathname + x.search + x.hash).replace(/^\/$/, "") }; }
                      catch { return { host: u.replace(/^https?:\/\//, ""), rest: "" }; }
                    };
                    return (
                      <>
                        <div className="bm-actions">
                          {queueRunning ? (
                            <button className="danger-button" onClick={stopQueue} disabled={stopping}>
                              {stopping ? <Loader size={15} className="spin" /> : <X size={15} />} {stopping ? text(language, "Stopping…", "جارٍ الإيقاف…") : text(language, "Stop", "إيقاف")}
                            </button>
                          ) : (
                            <button
                              className="primary-button"
                              disabled={!tickedIdx.length || !canWrite}
                              title={!canWrite ? text(language, "Read-only access, ask an admin for editor access", "وصول للقراءة فقط، اطلب صلاحية محرر من المسؤول") : undefined}
                              onClick={() => runQueue()}
                            >
                              <Globe2 size={15} />
                              {tickedIdx.length
                                ? text(language, `Check ${tickedIdx.length} ticked link${tickedIdx.length === 1 ? "" : "s"}`, `فحص ${tickedIdx.length} رابط محدد`)
                                : text(language, "Tick a link to check it", "حدد رابطاً لفحصه")}
                            </button>
                          )}
                          <label className="bm-reread" title={text(language, "Normally a page that looks the same as last time is skipped to save time. Tick this to read every ticked page again.", "عادةً تُتخطى الصفحة التي تبدو كما كانت في المرة السابقة لتوفير الوقت. فعّل هذا الخيار لقراءة كل الصفحات المحددة من جديد.")}>
                            <input type="checkbox" checked={reread} onChange={(e) => setReread(e.target.checked)} disabled={queueRunning} />
                            <span>{text(language, "Read pages again even if they look unchanged", "اقرأ الصفحات من جديد حتى لو بدت دون تغيير")}</span>
                          </label>
                          <span className="bm-hint">
                            <AlertCircle size={18} />
                            <span>
                              <b>{text(language, "Only ticked links are checked.", "تُفحص الروابط المحددة فقط.")}</b>
                              {" "}{text(language, "Press ▶ on a row to test just that one.", "اضغط ▶ في الصف لاختبار رابط واحد.")}
                            </span>
                          </span>
                          {!queueRunning && (
                            <button className="url-since-clear" onClick={() => setQueue([])}>
                              {text(language, "Clear list", "مسح القائمة")}
                            </button>
                          )}
                        </div>
                        <div className="bm-filters" role="tablist">
                          {filters.map((f) => (
                            <button
                              key={f.key}
                              type="button"
                              role="tab"
                              aria-selected={queueFilter === f.key}
                              className={`bm-chip${queueFilter === f.key ? " on" : ""}${f.key === "failed" && f.n ? " bad" : ""}`}
                              disabled={f.key !== "all" && !f.n}
                              onClick={() => setQueueFilter(f.key)}
                            >
                              {text(language, f.en, f.ar)} <b>{f.n}</b>
                            </button>
                          ))}
                          <input
                            className="bm-search"
                            type="search"
                            dir="ltr"
                            value={queueSearch}
                            onChange={(e) => setQueueSearch(e.target.value)}
                            placeholder={text(language, "Find a link…", "ابحث عن رابط…")}
                          />
                        </div>
                        <div className="bm-select-bar">
                          <label className="bm-tickall">
                            <input
                              type="checkbox"
                              className="bm-check"
                              disabled={!shown.length}
                              checked={shown.length > 0 && shownTicked === shown.length}
                              ref={(el) => { if (el) el.indeterminate = shownTicked > 0 && shownTicked < shown.length; }}
                              onChange={(e) => setTicked(shown, e.target.checked)}
                            />
                            {queueFilter === "all" && !needle
                              ? text(language, "Tick / untick all", "تحديد / إلغاء تحديد الكل")
                              : text(language, `Tick / untick the ${shown.length} shown`, `تحديد / إلغاء تحديد الـ ${shown.length} المعروضة`)}
                          </label>
                          <span className="bm-pick">
                            {text(language, "Only the first", "فقط أول")}
                            <input type="number" min={1} value={pickN || String(queue.length)} onChange={(e) => setPickN(e.target.value)} />
                            <button type="button" disabled={!shown.length} onClick={() => { const n = Math.max(1, parseInt(pickN || String(queue.length), 10) || 1); setQueue((q) => q.map((it, i) => (shown.includes(i) ? { ...it, selected: shown.indexOf(i) < n } : it))); }}>
                              {text(language, "shown", "المعروضة")}
                            </button>
                          </span>
                          <span>{text(language, `${tickedIdx.length} of ${queue.length} ticked`, `${tickedIdx.length} من ${queue.length} محدد`)}</span>
                          {!queueRunning && shownTicked > 0 && (
                            <button type="button" className="bm-select-remove" onClick={() => setQueue((q) => q.filter((it, i) => !(shown.includes(i) && it.selected !== false)))}>
                              <Trash2 size={11} /> {text(language, `Remove ${shownTicked} ticked`, `حذف ${shownTicked} محدد`)}
                            </button>
                          )}
                        </div>
                        <ul className="bm-list" ref={listRef} onWheel={() => { followRef.current = false; }} onTouchMove={() => { followRef.current = false; }}>
                          {!shown.length && <li className="bm-none">{text(language, "No links match.", "لا توجد روابط مطابقة.")}</li>}
                          {shown.map((i) => {
                            const it = queue[i];
                            const ticked = it.selected !== false;
                            const reason = it.status === "failed" || it.status === "skipped" || it.status === "pending" || it.status === "running" ? it.note || "" : "";
                            const { host, rest } = splitUrl(it.url);
                            return (
                              <li
                                key={it.url + i}
                                className={`bm-item bm-${it.status}${ticked ? " bm-ticked" : ""}`}
                                onClick={() => { if (it.status !== "running") setTicked([i], !ticked); }}
                              >
                                <input
                                  type="checkbox"
                                  className="bm-check"
                                  checked={ticked}
                                  disabled={it.status === "running"}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) => setTicked([i], e.target.checked)}
                                  aria-label={text(language, "Tick this link", "تحديد هذا الرابط")}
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
                                  title={[reason, it.lastSeenAt && `${text(language, "Last checked", "آخر فحص")}: ${new Date(it.lastSeenAt).toLocaleString()}`, it.url].filter(Boolean).join(", ")}
                                >
                                  <b>{host}</b><span>{rest}</span>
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
                                  data-tip={reason || undefined}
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
                                <button
                                  type="button"
                                  className="bm-starthere"
                                  disabled={queueRunning || !canWrite || it.status === "running"}
                                  title={text(language, "Check only this link", "افحص هذا الرابط فقط")}
                                  onClick={(e) => { e.stopPropagation(); runOnly(i); }}
                                >
                                  <PlayCircle size={15} />
                                </button>
                                {!queueRunning && (
                                  <button
                                    type="button"
                                    className="bm-starthere bm-rm"
                                    title={text(language, "Remove from the list", "إزالة من القائمة")}
                                    onClick={(e) => { e.stopPropagation(); setQueue((q) => q.filter((_, j) => j !== i)); }}
                                  >
                                    <X size={13} />
                                  </button>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                        {lastRun && (
                          <p className="bm-summary">
                            <Timer size={11} className="bm-summary-icon" />
                            {text(language, `last run took ${(lastRun.totalMs / 1000).toFixed(1)}s`, `استغرق آخر تشغيل ${(lastRun.totalMs / 1000).toFixed(1)} ث`)}
                            {lastRun.slowedTo ? ` · ${text(language, `slowed down to ${lastRun.slowedTo} at once because the websites were struggling`, `تم التخفيف إلى ${lastRun.slowedTo} في الوقت نفسه لأن المواقع كانت بطيئة`)}` : ""}
                            {lastRun.rechecked ? ` · ${text(language, `${lastRun.rechecked} link${lastRun.rechecked === 1 ? "" : "s"} double-checked on their own`, `تمت إعادة فحص ${lastRun.rechecked} رابط منفرداً`)}` : ""}
                            {" · "}
                            <button type="button" className="bm-log-link" onClick={downloadRunLog}>
                              <Download size={11} /> {text(language, "Download log", "تنزيل السجل")}
                            </button>
                            {failedCount > 0 && !queueRunning && (
                              <>
                                {" · "}
                                <button type="button" className="bm-log-link" onClick={rerunFailed} disabled={!canWrite}>
                                  <RotateCcw size={11} /> {text(language, `Re-run ${failedCount} failed`, `إعادة فحص ${failedCount} فاشلة`)}
                                </button>
                              </>
                            )}
                          </p>
                        )}
                      </>
                    );
                  })()}
                </div>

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
            <section className={`upload-center img-center${files.length ? " has-files" : ""}`}>
              {!files.length ? (
                <>
                  <div>
                    <h2>{text(language, "Upload tender documents", "رفع مستندات العطاءات")}</h2>
                    <p>{text(language, "Drop an image, PDF, Word (.docx) or text file. The viewer and source picker appear as soon as a file is added.", "أفلت صورة أو ملف PDF أو Word (.docx) أو نصياً. يظهر العارض ومحدد المصدر فور إضافة ملف.")}</p>
                  </div>
                  <label
                    className={`center-drop-zone ${isDragging ? "dragging" : ""}`}
                    onDragOver={(event) => { event.preventDefault(); setIsDragging(true); }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={handleDrop}
                  >
                    <input type="file" accept="image/*,application/pdf,.pdf,.docx,.txt,text/plain" multiple onChange={handleInput} />
                    <UploadCloud size={32} />
                    <span>{text(language, "Drag and drop files here", "اسحب الملفات وأفلتها هنا")}</span>
                    <em className="drop-browse">{text(language, "or click to browse", "أو انقر للاستعراض")}</em>
                  </label>
                </>
              ) : (
                <div className="img-workspace">
                  <div className="img-viewer">
                    {(() => {
                      const i = Math.min(previewIdx, files.length - 1);
                      const f = files[i];
                      const url = fileUrls[i];
                      const isImg = f.type.startsWith("image/");
                      const isPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
                      return (
                        <>
                          <div className="viewer-toolbar">
                            <div className="viewer-quicklinks">
                              <span className="img-file-name" dir="auto" title={f.name}>{f.name}</span>
                              <a href={url} target="_blank" rel="noreferrer" className="viewer-quicklink">
                                <Download size={13} /> {text(language, "Open in new tab", "فتح في تبويب جديد")}
                              </a>
                            </div>
                            {files.length > 1 && (
                              <span className="img-count">{i + 1} / {files.length}</span>
                            )}
                          </div>
                          <div
                            className={`viewer-stage img-stage ${isImg ? "clickable" : ""}`}
                            onClick={() => isImg && setFullScreenImage(url)}
                          >
                            {isImg ? (
                              <img src={url} alt={f.name} />
                            ) : isPdf ? (
                              <iframe className="modal-pdf-frame" src={url} title={f.name} />
                            ) : (
                              <div className="viewer-unsupported">
                                <FileText size={30} />
                                <span>{text(language, "No inline preview for this file type, it will still be read when you extract.", "لا تتوفر معاينة لهذا النوع من الملفات، سيتم قراءته عند الاستخراج.")}</span>
                              </div>
                            )}
                          </div>
                          {files.length > 1 && (
                            <div className="img-thumbs">
                              {files.map((file, j) => (
                                <button key={file.name + j} type="button" className={j === i ? "on" : ""} onClick={() => setPreviewIdx(j)} title={file.name}>
                                  {uploadedImagePreviews[j] ? <img src={uploadedImagePreviews[j]} alt="" /> : <FileText size={20} />}
                                </button>
                              ))}
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>

                  <aside className="img-side">
                    <div className={`source-card${!sourceId ? " source-card-empty" : ""}`}>
                      <div className="source-card-label">
                        <AlertCircle size={15} className="source-card-icon" />
                        <div>
                          <strong>{text(language, "Select image source", "حدد مصدر الصورة")}</strong>
                          <p>
                            {!sourceId
                              ? text(language, "⚠ You must select a source before extracting.", "⚠ يجب تحديد مصدر قبل الاستخراج.")
                              : text(language, "Which source did this come from? Required for proper classification.", "من أي مصدر جاء هذا؟ مطلوب للتصنيف الصحيح.")}
                          </p>
                        </div>
                      </div>
                      <div className="source-card-picker">{sourcePicker()}</div>
                    </div>

                    <div className="file-list">
                      {files.map((file, j) => (
                        <div key={file.name + j} className={j === Math.min(previewIdx, files.length - 1) ? "on" : ""} onClick={() => setPreviewIdx(j)}>
                          <FileImage size={15} />
                          <span title={file.name}>{file.name}</span>
                          <button
                            type="button"
                            className="file-remove"
                            title={text(language, "Remove this file", "إزالة هذا الملف")}
                            onClick={(e) => { e.stopPropagation(); removeFile(j); }}
                          >
                            <X size={13} />
                          </button>
                        </div>
                      ))}
                    </div>

                    <label
                      className={`img-add${isDragging ? " dragging" : ""}`}
                      onDragOver={(event) => { event.preventDefault(); setIsDragging(true); }}
                      onDragLeave={() => setIsDragging(false)}
                      onDrop={handleDrop}
                    >
                      <input type="file" accept="image/*,application/pdf,.pdf,.docx,.txt,text/plain" multiple onChange={handleInput} />
                      <FilePlus2 size={15} /> {text(language, "Add more files", "إضافة ملفات أخرى")}
                    </label>

                    {uploadError && (
                      <div className="api-error">
                        <AlertCircle size={16} />
                        <span>{uploadError}</span>
                      </div>
                    )}

                    <div className="img-actions">
                      <button
                        className="primary-button"
                        disabled={!files.length || !sourceId || (progress > 0 && progress < 100) || !canWrite}
                        title={!canWrite ? text(language, "Read-only access, ask an admin for editor access", "وصول للقراءة فقط، اطلب صلاحية محرر من المسؤول") : undefined}
                        onClick={processFiles}
                      >
                        {progress > 0 && progress < 100
                          ? text(language, "Processing…", "جارٍ المعالجة…")
                          : !sourceId
                            ? text(language, "Select a source first", "اختر مصدراً أولاً")
                            : text(language, `Extract tenders (${files.length})`, `استخراج العطاءات (${files.length})`)}
                      </button>
                      <button type="button" className="url-since-clear" disabled={progress > 0 && progress < 100} onClick={clearFiles}>
                        {text(language, "Clear all", "مسح الكل")}
                      </button>
                    </div>
                  </aside>
                </div>
              )}
            </section>
            )}

            {(ingestMode === "review" || ingestMode === "approved") && (
            <section className="table-panel">
              <>
                <div className="rv-banner">
                  {ingestMode === "approved" ? text(language, "Approved tenders", "العطاءات المعتمدة") : text(language, "Pending AI tenders", "عطاءات AI المعلقة")}{" "}
                  <span>{ingestMode === "approved" ? approvedCount : reviewCount}</span>
                </div>
                <div className="rv-toolbar">
                  <label className="rv-filter">
                    <Filter size={14} />
                    <Select value={rvDupOnly ? "dup" : completeness} onChange={(e) => { const v = e.target.value; setRvDupOnly(v === "dup"); setCompleteness(v === "dup" ? "all" : (v as typeof completeness)); setRvPage(0); }}>
                      <option value="all">{text(language, "All", "الكل")}</option>
                      <option value="ready">{text(language, "Ready to publish", "جاهز للنشر")}</option>
                      <option value="missing">{text(language, "Missing fields", "حقول ناقصة")}</option>
                      <option value="dup">{text(language, "Duplicates", "المكررة")}</option>
                    </Select>
                  </label>
                  {(() => {
                    const picked = pickedTenders();
                    const allPicked = rvShown.length > 0 && picked.length === rvShown.length;
                    return (
                      <>
                        <button type="button" className="rv-btn rv-btn--plain" disabled={!rvShown.length} onClick={() => setSelectedIds(allPicked ? new Set() : new Set(rvShown.map((t) => t.id)))}>
                          {allPicked ? <CheckSquare size={15} /> : <Square size={15} />} {allPicked ? text(language, "Deselect all", "إلغاء تحديد الكل") : text(language, "Select all", "تحديد الكل")}
                        </button>
                        {hasRole(role, "admin") && (
                          <button type="button" className="rv-btn rv-btn--red" disabled={!picked.length} onClick={() => deleteTenders(picked.map((t) => t.id))}>
                            <Trash2 size={15} /> {text(language, `Delete selected (${picked.length})`, `حذف المحدد (${picked.length})`)}
                          </button>
                        )}
                        {ingestMode === "review" && (
                          <button type="button" className="rv-btn rv-btn--green" disabled={!canWrite || bulkBusy || !picked.length} onClick={publishPicked}>
                            {bulkBusy ? <Loader size={15} className="spin" /> : <CheckCircle2 size={15} />} {text(language, `Publish selected (${picked.length})`, `نشر المحدد (${picked.length})`)}
                          </button>
                        )}
                      </>
                    );
                  })()}
                  <button type="button" className={`rv-icon${refreshing ? " busy" : ""}`} disabled={refreshing} onClick={reloadList} title={text(language, "Reload the list from the server, shows tenders added by other users or scheduled runs. Edits already typed are kept.", "إعادة تحميل القائمة من الخادم، تظهر العطاءات التي أضافها مستخدمون آخرون أو التشغيلات المجدولة. تعديلاتك المكتوبة تبقى.")}><RefreshCw size={16} className={refreshing ? "spin" : undefined} /></button>
                  <span className="rv-spacer" />
                  <label className="rv-size" title={text(language, "Tenders per page", "عدد العطاءات في الصفحة")}>
                    <List size={14} />
<input
                      type="number"
                      min={1}
                      max={1000}
                      value={rvSizeText}
                      onChange={(e) => {
                        setRvSizeText(e.target.value);
                        const n = parseInt(e.target.value, 10);
                        if (n >= 1) { setRvSize(Math.min(1000, n)); setRvPage(0); }
                      }}
                      onBlur={() => setRvSizeText(String(rvSize))}
                    />
                  </label>
                  <button className="export-button" onClick={exportCsv}><Download size={14} /> {text(language, "Export CSV", "تصدير CSV")}</button>
                </div>
              </>

              {(() => {
                const advanced =
                  (sourceFilter ? 1 : 0) + (entityFilter.trim() ? 1 : 0) + (noticeFilter ? 1 : 0) + (statusFilter ? 1 : 0) +
                  (categoryFilter !== "All" ? 1 : 0) + (pubFrom || pubTo ? 1 : 0) + (addedFrom || addedTo ? 1 : 0) + (deadFrom || deadTo ? 1 : 0);
                const todayOn = addedFrom === dayISO(0) && addedTo === dayISO(0);
                const chips: { key: string; label: string; clear: () => void }[] = [];
                if (query.trim()) chips.push({ key: "q", label: `“${query.trim()}”`, clear: () => setQuery("") });
                if (originFilter !== "all") chips.push({ key: "o", label: originFilter === "image" ? text(language, "From images", "من الصور") : text(language, "From links", "من الروابط"), clear: () => setOriginFilter("all") });
                if (thisRun) chips.push({ key: "run", label: text(language, "This run", "هذا التشغيل"), clear: () => setThisRun(false) });
                if (completeness !== "all") chips.push({ key: "c", label: completeness === "missing" ? text(language, "Missing fields", "حقول ناقصة") : text(language, "Ready to publish", "جاهز للنشر"), clear: () => setCompleteness("all") });
                if (sourceFilter) chips.push({ key: "s", label: `${text(language, "Source", "المصدر")}: ${filterSources.find((x) => x.id === sourceFilter)?.name || sourceFilter}`, clear: () => setSourceFilter(0) });
                if (entityFilter.trim()) chips.push({ key: "e", label: `${text(language, "Entity", "الجهة")}: ${entityFilter.trim()}`, clear: () => setEntityFilter("") });
                if (noticeFilter) chips.push({ key: "n", label: `${text(language, "Notice", "النوع")}: ${(() => { const n = adTypes.find((x) => x.id === noticeFilter); return n ? (language === "ar" ? n.name_ar : n.name_en) : noticeFilter; })()}`, clear: () => setNoticeFilter(0) });
                if (statusFilter) chips.push({ key: "st", label: tenderStatusText(language, statusFilter as TenderStatus), clear: () => setStatusFilter("") });
                if (categoryFilter !== "All") chips.push({ key: "cat", label: `${text(language, "Category", "الفئة")}: ${categories.find((x) => String(x.id) === categoryFilter)?.name || categoryFilter}`, clear: () => setCategoryFilter("All") });
                if (pubFrom || pubTo) chips.push({ key: "p", label: `${text(language, "Published", "النشر")}: ${describeRange(pubFrom, pubTo, language)}`, clear: () => { setPubFrom(""); setPubTo(""); } });
                if (deadFrom || deadTo) chips.push({ key: "d", label: `${text(language, "Deadline", "الإغلاق")}: ${describeRange(deadFrom, deadTo, language)}`, clear: () => { setDeadFrom(""); setDeadTo(""); } });
                if (addedFrom || addedTo) chips.push({ key: "a", label: `${text(language, "Added", "الإضافة")}: ${describeRange(addedFrom, addedTo, language)}`, clear: () => { setAddedFrom(""); setAddedTo(""); } });
                const total = ingestMode === "approved" ? approvedCount : reviewCount;
                return (
                  <div className="filter-bar">
                    <div className="filter-row">
                      <div className="search-wrap">
                        <Search size={16} />
                        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={text(language, "Search title, entity, number or ID", "ابحث بالعنوان أو الجهة أو الرقم أو المعرّف")} />
                      </div>
                      <div className="seg" role="group" aria-label={text(language, "Origin", "المصدر")}>
                        {([["all", "All", "الكل"], ["image", "Images", "الصور"], ["link", "Links", "الروابط"]] as const).map(([v, en, ar]) => (
                          <button key={v} type="button" className={originFilter === v ? "on" : ""} onClick={() => setOriginFilter(v)}>{text(language, en, ar)}</button>
                        ))}
                      </div>
                      <label className="sort-select">
                        <ArrowUpDown size={14} />
                        <Select value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)}>
                          <option value="newest">{text(language, "Newest added", "الأحدث إضافة")}</option>
                          <option value="oldest">{text(language, "Oldest added", "الأقدم إضافة")}</option>
                          <option value="deadline">{text(language, "Nearest deadline", "أقرب إغلاق")}</option>
                          <option value="publish">{text(language, "Latest published", "الأحدث نشراً")}</option>
                          <option value="id">{text(language, "ID", "المعرّف")}</option>
                        </Select>
                      </label>
                      <button className={`filter-button ${showFilter ? "active" : ""}`} onClick={() => setShowFilter(!showFilter)}>
                        <ListFilter size={15} /> {text(language, "More filters", "مزيد من التصفية")}
                        {advanced > 0 && <span className="filter-badge">{advanced}</span>}
                      </button>
                    </div>
                    <div className="filter-row filter-row--chips">
                      {runIds && runIds.size > 0 && (
                        <button className={`qchip${thisRun ? " on" : ""}`} onClick={() => setThisRun(!thisRun)}>
                          <Sparkles size={13} /> {text(language, `This run (${runIds.size})`, `هذا التشغيل (${runIds.size})`)}
                        </button>
                      )}
                      <button className={`qchip${todayOn ? " on" : ""}`} onClick={() => { setAddedFrom(todayOn ? "" : dayISO(0)); setAddedTo(todayOn ? "" : dayISO(0)); }}>
                        <CalendarPlus size={13} /> {text(language, "Added today", "أُضيفت اليوم")}
                      </button>
                      {(
                        <button className={`qchip${rvDupOnly ? " on" : ""}`} onClick={() => { setRvDupOnly(!rvDupOnly); setRvPage(0); }}>
                          <Copy size={13} /> {text(language, "Duplicates", "المكررة")}{dupIds.size > 0 && ` (${dupIds.size})`}
                        </button>
                      )}
                      <button className={`qchip${completeness === "ready" ? " on" : ""}`} onClick={() => setCompleteness(completeness === "ready" ? "all" : "ready")}>
                        <CheckCircle2 size={13} /> {text(language, "Ready to publish", "جاهز للنشر")}
                      </button>
                    </div>
                    {showFilter && (
                      <div className="filter-menu">
                        <label>
                          {text(language, "Source", "المصدر")}
                          <Select value={sourceFilter} onChange={(e) => setSourceFilter(Number(e.target.value))}>
                            <option value={0}>{text(language, "All sources", "كل المصادر")}</option>
                            {filterSources.map((x) => <option key={x.id} value={x.id}>{x.name || `#${x.id}`}</option>)}
                          </Select>
                        </label>
                        <label>
                          {text(language, "Issuing entity", "الجهة المصدرة")}
                          <input value={entityFilter} onChange={(e) => setEntityFilter(e.target.value)} placeholder={text(language, "Part of the name…", "جزء من الاسم…")} />
                        </label>
                        <label>
                          {text(language, "Notice type", "نوع العطاء")}
                          <Select value={noticeFilter} onChange={(e) => setNoticeFilter(Number(e.target.value))}>
                            <option value={0}>{text(language, "All types", "كل الأنواع")}</option>
                            {adTypes.map((n) => <option key={n.id} value={n.id}>{language === "ar" ? n.name_ar : n.name_en}</option>)}
                          </Select>
                        </label>
                        <label>
                          {text(language, "Tender status", "حالة العطاء")}
                          <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                            <option value="">{text(language, "Any status", "أي حالة")}</option>
                            {TENDER_STATUSES.map((x) => <option key={x.value} value={x.value}>{language === "ar" ? x.ar : x.en}</option>)}
                          </Select>
                        </label>
                        <label>
                          {text(language, "Category", "الفئة")}
                          <Select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}>
                            <option value="All">{text(language, "All categories", "كل الفئات")}</option>
                            {categories.map((category) => <option key={category.id} value={category.id}>{category.id} · {category.name}</option>)}
                          </Select>
                        </label>
                        <div className="filter-dates">
                          <DateRangePicker language={language} icon={<CalendarDays size={14} />} label={text(language, "Deadline", "الإغلاق")} from={deadFrom} to={deadTo} onChange={(f, t) => { setDeadFrom(f); setDeadTo(t); }} />
                          <DateRangePicker language={language} icon={<CalendarDays size={14} />} label={text(language, "Published", "النشر")} from={pubFrom} to={pubTo} onChange={(f, t) => { setPubFrom(f); setPubTo(t); }} />
                          <DateRangePicker language={language} icon={<CalendarPlus size={14} />} label={text(language, "Added to system", "الإضافة للنظام")} from={addedFrom} to={addedTo} onChange={(f, t) => { setAddedFrom(f); setAddedTo(t); }} />
                        </div>
                      </div>
                    )}
                    <div className="filter-summary">
                      <span>{text(language, `Showing ${tabTenders.length} of ${total}`, `عرض ${tabTenders.length} من ${total}`)}</span>
                      {chips.map((c) => (
                        <span key={c.key} className="fchip">{c.label}<button type="button" onClick={c.clear} aria-label={text(language, "Remove filter", "إزالة التصفية")}><X size={11} /></button></span>
                      ))}
                      {chips.length > 0 && <button type="button" className="fclear" onClick={clearAllFilters}>{text(language, "Clear all", "مسح الكل")}</button>}
                    </div>
                  </div>
                );
              })()}

              {(() => {
                const pages = Math.max(1, Math.ceil(rvShown.length / rvSize));
                const page = Math.min(rvPage, pages - 1);
                const from = page * rvSize;
                const slice = rvShown.slice(from, from + rvSize);
                const pager = (
                  <div className="rv-pager">
                    <button type="button" disabled={page === 0} onClick={() => setRvPage(page - 1)}>
                      {language === "ar" ? <ChevronRight size={15} /> : <ChevronLeft size={15} />} {text(language, "Previous", "السابق")}
                    </button>
                    <button type="button" disabled={page >= pages - 1} onClick={() => setRvPage(page + 1)}>
                      {text(language, "Next", "التالي")} {language === "ar" ? <ChevronLeft size={15} /> : <ChevronRight size={15} />}
                    </button>
                    <span>
                      {rvShown.length
                        ? text(language, `Showing ${from + 1} - ${from + slice.length} of ${rvShown.length}`, `عرض النتائج ${from + 1} - ${from + slice.length} من أصل ${rvShown.length} سجلاً`)
                        : text(language, "No records", "لا توجد سجلات")}
                    </span>
                  </div>
                );
                return (
                  <div className="rv-list">
                    {pager}
                    <div className="rv-head">
                      <span /><span>{text(language, "Tender info", "معلومات العطاء")}</span><span>{text(language, "Fields", "المجالات")}</span>
                      <span>{text(language, "Dates", "التواريخ")}</span><span>{text(language, "Attachments", "المرفقات")}</span><span />
                    </div>
                    {slice.map((t) => (
                      <ReviewCard
                        key={t.id}
                        t={t}
                        language={language}
                        canWrite={canWrite}
                        isAdmin={hasRole(role, "admin")}
                        dup={dupIds.has(t.id)}
                        adTypes={adTypes}
                        missing={reviewMissing(t)}
                        items={buildViewItems(t)}
                        sourceNode={sourceField({
                          dataField: "sourceId",
                          value: t.sourceId,
                          label: t.sourceName || sourceLabel(t.sourceId),
                          region: t.country || countryCode,
                          chosen: (id) => editReview(t.id, "sourceId", String(id)),
                        })}
                        searchEntities={searchEntities(t.country)}
                        onEdit={(f, v) => editReview(t.id, f, v)}
                        onPatch={(patch) => patchReview(t.id, patch)}
                        onCategories={(ids) => patchReview(t.id, { categoryIds: ids, categoryId: ids[0] || 0 })}
                        onPreview={(url) => openPreview(t, url)}
                        onPublish={() => publishCard(t.id)}
                        onCancel={() => { localEditRef.current.delete(t.id); refreshTenders(); }}
                        selected={selectedIds.has(t.id)}
                        onSelect={() => toggleSelectOne(t.id)}
                        onDelete={() => deleteTenders([t.id])}
                        publishing={publishingIds.has(t.id)}
                        approved={ingestMode === "approved"}
                      />
                    ))}
                    {!slice.length && (
                      <div className="empty-state">
                        {(ingestMode === "approved" ? approvedCount : reviewCount) > 0
                          ? <>{text(language, "No tenders match these filters.", "لا توجد عطاءات تطابق هذه التصفية.")}{" "}<button type="button" className="fclear" onClick={clearAllFilters}>{text(language, "Clear all filters", "مسح كل التصفية")}</button></>
                          : ingestMode === "approved"
                            ? text(language, "No approved tenders yet. Publish some to see them here.", "لا توجد عطاءات معتمدة بعد. انشر بعضها لترى النتائج هنا.")
                            : <>{text(language, "Nothing to review for", "لا شيء للمراجعة في")} {activeCountry.name}. {text(language, "Add tenders from the Images or Links tab.", "أضف عطاءات من تبويب الصور أو الروابط.")}</>}
                      </div>
                    )}
                    {slice.length > 0 && pager}
                  </div>
                );
              })()}
            </section>
            )}
          </div>
          )}
        </main>
      </div>
      {/* Processing Overlay, image upload (has %) or URL extraction (indeterminate) */}
      {progress > 0 && progress < 100 && (
        <div className="processing-overlay">
          <div className="processing-spinner">
            <Loader size={48} className="spin" />
            <h3>{text(language, "Processing Tender Image", "جارٍ معالجة صورة العطاء")}</h3>
            <p>{`${progress}% ${text(language, "Complete", "مكتمل")}`}</p>
            <div className="progress-bar">
              <span style={{ width: `${progress}%` }} />
            </div>
          </div>
        </div>
      )}

      {/* Image / PDF preview, the old document viewer, now opened on demand from a row. */}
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
                    {pt.sourceUrl && /^https?:\/\//i.test(pt.sourceUrl) && (
                      <a href={pt.sourceUrl} target="_blank" rel="noreferrer" className="viewer-quicklink" title={text(language, "Open the source page", "فتح صفحة المصدر")}>
                        <Globe2 size={13} /> {text(language, "Source page", "صفحة المصدر")}
                      </a>
                    )}
                  </div>
                  {viewItems.length > 1 && (
                    <Select
                      className="viewer-select"
                      value={viewItems.indexOf(active)}
                      onChange={(e) => setViewActiveIndex(Number(e.target.value))}
                    >
                      {viewItems.map((item, i) => (
                        <option key={item.url} value={i}>{item.label}</option>
                      ))}
                    </Select>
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
                      <span>{text(language, "No inline preview for this file, open it above.", "لا تتوفر معاينة لهذا الملف، افتحه من الأعلى.")}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
      {pendingAdd && (() => {
        const have = new Set(queue.map((it) => it.url));
        const dupes = pendingAdd.links.filter((u) => have.has(u)).length;
        const close = () => setPendingAdd(null);
        return (
          <div className="modal-backdrop" onClick={close}>
            <div className="summary-modal" onClick={(e) => e.stopPropagation()}>
              <h2>{text(language, "You already have a list", "لديك قائمة بالفعل")}</h2>
              <p>
                {text(
                  language,
                  `“${pendingAdd.name}” has ${pendingAdd.links.length} links (${dupes} already in your list). Merge it into the current ${queue.length} links, or run only this file?`,
                  `«${pendingAdd.name}» يحتوي ${pendingAdd.links.length} رابطاً (${dupes} موجودة بالفعل في قائمتك). هل تدمجه مع الروابط الحالية (${queue.length}) أم تفحص هذا الملف فقط؟`,
                )}
              </p>
              <div className="summary-actions">
                <button className="primary-button full-width" onClick={() => { addLinksToQueue(pendingAdd.links); close(); }}>
                  {text(language, `Merge (duplicates removed, +${pendingAdd.links.length - dupes} new)`, `دمج (حذف المكرر، +${pendingAdd.links.length - dupes} جديد)`)}
                </button>
                <button className="summary-dismiss" onClick={() => { addLinksToQueue(pendingAdd.links, true); close(); }}>
                  {text(language, "Run only this file", "فحص هذا الملف فقط")}
                </button>
                <button className="summary-dismiss" onClick={close}>{text(language, "Cancel", "إلغاء")}</button>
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
                {/* IDs and real dates are required by the TenderJo handoff, no "publish anyway" while one is missing. */}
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
      {report && (
        <RunReport
          report={report}
          language={language}
          onRerunFailed={report.via === "batch" ? () => { setReport(null); setIngestMode("url"); setTimeout(rerunFailed, 0); } : undefined}
          onClose={() => {
            const r = report;
            setReport(null);
            if (r.added > 0) {
              setRunIds(new Set(r.ids));
              setThisRun(true);
              setShowFilter(false);
              setIngestMode("review");
            }
          }}
        />
      )}
      <button
        type="button"
        className={`to-top${showTop ? " show" : ""}`}
        onClick={scrollToTop}
        tabIndex={showTop ? 0 : -1}
        aria-hidden={!showTop}
        aria-label={text(language, "Back to top", "العودة إلى الأعلى")}
        title={text(language, "Back to top", "العودة إلى الأعلى")}
      >
        <ArrowUp size={20} />
      </button>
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
  // A saved token can be stale (the API forgets sessions on restart): ask the server before showing the app.
  // A 401 here is handled by the fetch interceptor in auth.ts (clears the token, reloads to the login screen).
  const [checked, setChecked] = useState(() => !getToken());
  useEffect(() => {
    if (checked) return;
    fetch("/api/me").then((r) => r.json()).then((d) => setAllowedCountries(d?.countries)).catch(() => {}).finally(() => setChecked(true));
  }, [checked]);
  if (!authed) return <Login onAuth={() => { setAuthed(true); setChecked(true); }} />;
  return checked ? <App /> : null;
}

installTooltips();
createRoot(document.getElementById("root")!).render(<><Root /><DialogHost /></>);
