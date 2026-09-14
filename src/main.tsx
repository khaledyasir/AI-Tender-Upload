import { ChangeEvent, DragEvent, FormEvent, useMemo, useRef, useState, useEffect } from "react";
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
  FileText,
  Sparkles,
  Lock,
  Paperclip,
} from "lucide-react";
import "./styles.css";
import { CategoryTreeSelect, getCategoryLabel } from "./CategoryTreeSelect";
import { clearToken, getToken, getUser, getAvatar, setAvatar } from "./auth";
import { loadDraft, saveDraft, clearDraft } from "./drafts";
import { CountryPicker } from "./CountryPicker";
import { ProfileMenu } from "./ProfileMenu";
import { Profile } from "./Profile";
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
  TENDER_STATUSES,
  NOTICE_TYPES,
  columnLabel,
  text,
  reviewStateText,
  tenderStatusText,
  noticeTypeText,
  countries,
  categories,
  todayISO,
  emptyTender,
  completeTender,
  isImageSrc,
  REQUIRED_FIELDS,
  formatUploadDate,
} from "./lib";

function App() {
  const [countryCode, setCountryCode] = useState("JO");
  const [language, setLanguage] = useState<"en" | "ar">("en");
  const [tenders, setTenders] = useState<Tender[]>([]);
  const [loadingTenders, setLoadingTenders] = useState(true);
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [entities, setEntities] = useState<EntityRow[]>([]);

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
  const [ingestMode, setIngestMode] = useState<"images" | "url" | "scheduled" | "profile">("images");
  const username = getUser();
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
  const [queue, setQueue] = useState<QueueItem[]>([]); // bookmark-file batch
  const [queueLimit, setQueueLimit] = useState(1); // process only the first N of the queue
  const [queueRunning, setQueueRunning] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [fullScreenImage, setFullScreenImage] = useState<string | null>(null);
  const [showDetailModal, setShowDetailModal] = useState(false);
  const [showFilter, setShowFilter] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [tenderTab, setTenderTab] = useState<"review" | "approved">("review");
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
  useEffect(() => setViewActiveIndex(0), [selected.id]);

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
            tenderKind(tender) === ingestMode &&
            (categoryFilter === "All" ||
              String(tender.categoryId) === categoryFilter) &&
            `${tender.tndrNameEn} ${tender.tndrNameAr} ${tender.entityName} ${tender.tenderNumber} ${tender.id}`
              .toLowerCase()
              .includes(query.toLowerCase()),
        )
        .sort((a, b) => a.id - b.id),
    [categoryFilter, countryCode, ingestMode, query, tenders],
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
      setTenderTab("review");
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
  ): Promise<{ tenders: Partial<Tender>[]; skipped?: string; error?: string; note?: string }> => {
    try {
      const res = await fetch("/api/extract-tender-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, country: countryCode, sourceId, sinceDate: sinceDate || undefined }),
      });
      const data = (await res.json().catch(() => null)) as {
        tenders?: Partial<Tender>[];
        errors?: { url: string; error: string }[];
        error?: string;
        skipped?: boolean;
        message?: string;
        note?: string;
      } | null;
      if (data?.skipped) return { tenders: [], skipped: data.message || "nothing new" };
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

  // Cross-run dedupe key: tender number within a country. With no number, fall
  // back to title + a disambiguator (issuing entity, or the source-page host)
  // so two unrelated tenders with similar generic titles don't collapse.
  const tenderDedupeKey = (t: Partial<Tender>) => {
    const c = (t.country || countryCode).toUpperCase();
    const num = (t.tenderNumber || "").trim().toLowerCase();
    if (num) return `${c}|#${num}`;
    const title = (t.tndrNameAr || t.tndrNameEn || "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase()
      .slice(0, 60);
    if (!title) return "";
    let host = "";
    try {
      host = t.sourceUrl ? new URL(t.sourceUrl).host : "";
    } catch {
      /* ignore */
    }
    const disambig = (t.entityName || "").trim().toLowerCase() || host;
    return `${c}|${disambig}|${title}`;
  };

  // Split freshly-extracted tenders into ones not already in the database and a
  // count of the ones that were (same tender number → already pulled).
  const splitAgainstExisting = (incoming: Partial<Tender>[]) => {
    const have = new Set(tenders.map(tenderDedupeKey).filter(Boolean));
    const fresh: Partial<Tender>[] = [];
    let duplicates = 0;
    for (const t of incoming) {
      const k = tenderDedupeKey(t);
      if (k && have.has(k)) {
        duplicates++;
        continue;
      }
      if (k) have.add(k); // also collapse repeats within this run
      fresh.push(t);
    }
    return { fresh, duplicates };
  };

  // Save extracted rows in one bulk transaction. Returns the completed rows
  // (with DB ids) plus how many the server rejected as already-on-file (a
  // backstop for stale client dedupe state).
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
    let serverDupes = 0;
    const kept: Tender[] = [];
    rows.forEach((t, i) => {
      const r = results[i];
      if (r?.duplicate) serverDupes++;
      else {
        if (r?.id) t.id = Number(r.id);
        kept.push(t);
      }
    });
    return { rows: kept, serverDupes };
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
      const { fresh, duplicates } = splitAgainstExisting(out.tenders);
      if (!fresh.length) {
        setBlockingNotice(
          text(
            language,
            `All ${duplicates} tender${duplicates === 1 ? "" : "s"} on the page were already pulled earlier — nothing new to save.`,
            `جميع العطاءات (${duplicates}) في الصفحة تم سحبها سابقاً — لا يوجد جديد لحفظه.`,
          ),
        );
        return;
      }
      const { rows, serverDupes } = await saveExtracted(fresh);
      if (!rows.length) {
        setBlockingNotice(
          text(
            language,
            "Every tender on the page was already on file — nothing new saved.",
            "كل عطاء في الصفحة موجود مسبقاً — لم يُحفظ أي جديد.",
          ),
        );
        return;
      }
      const freshList = (await (await fetch(tendersUrl)).json()) as Tender[];
      setTenders(freshList.map(completeTender));
      setTenderTab("review");
      setTenderUrl("");
      setWatchAdd("");
      setExtractionSummary({
        tenders: rows.length,
        images: 0,
        failed: 0,
        firstId: rows[0]?.id ?? 0,
        via: "url",
        duplicates: duplicates + serverDupes,
        message: out.note,
        sourceUrl: importedUrl,
      });
    } catch (err) {
      setUrlError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      setUrlBusy(false);
    }
  };

  // Parse an exported browser bookmarks file into a link queue.
  const MAX_QUEUE = 80;
  const loadBookmarks = async (file: File) => {
    setUrlError("");
    setUrlNotice("");
    const doc = new DOMParser().parseFromString(await file.text(), "text/html");
    let urls = Array.from(
      new Set(
        Array.from(doc.querySelectorAll("a[href]"))
          .map((a) => a.getAttribute("href") || "")
          .filter((h) => /^https?:\/\//i.test(h)),
      ),
    );
    if (!urls.length) {
      setUrlError(text(language, "No web links found in that file.", "لم يتم العثور على روابط في هذا الملف."));
      setQueue([]);
      return;
    }
    if (urls.length > MAX_QUEUE) {
      urls = urls.slice(0, MAX_QUEUE);
      setUrlNotice(
        text(language, `Using the first ${MAX_QUEUE} links.`, `سيتم استخدام أول ${MAX_QUEUE} رابط.`),
      );
    }
    setQueue(urls.map((url) => ({ url, status: "pending", found: 0 })));
    setQueueLimit(urls.length);
  };

  // Work through the queue one link at a time: skip (nothing new / site down) →
  // next; collect everything found, then save in one pass.
  const runQueue = async () => {
    if (!sourceId || !queue.length || queueRunning) return;
    setQueueRunning(true);
    setUrlError("");
    setUrlNotice("");
    const collected: Partial<Tender>[] = [];
    let failed = 0;
    let noNew = 0;
    const runCount = Math.min(queue.length, Math.max(1, queueLimit));
    for (let i = 0; i < runCount; i++) {
      const item = queue[i];
      setQueue((q) => q.map((it, idx) => (idx === i ? { ...it, status: "running" } : it)));
      const out = await extractOneUrl(item.url);
      let next: QueueItem;
      if (out.skipped) { noNew++; next = { ...item, status: "skipped", found: 0, note: out.skipped }; }
      else if (out.error) { failed++; next = { ...item, status: "failed", found: 0, note: out.error }; }
      else {
        collected.push(...out.tenders);
        next = { ...item, status: "done", found: out.tenders.length };
      }
      setQueue((q) => q.map((it, idx) => (idx === i ? next : it)));
    }
    const { fresh: toSave, duplicates } = splitAgainstExisting(collected);

    const { rows, serverDupes } = toSave.length
      ? await saveExtracted(toSave)
      : { rows: [] as Tender[], serverDupes: 0 };
    const totalDupes = duplicates + serverDupes;
    setQueueRunning(false);

    // Nothing new across the whole batch → a modal the user must acknowledge.
    if (!rows.length) {
      setBlockingNotice(
        text(
          language,
          `Batch finished — no new tenders. ${totalDupes} already on file, ${noNew} link(s) had nothing new, ${failed} failed.`,
          `انتهت الدفعة — لا عطاءات جديدة. ${totalDupes} موجودة مسبقاً، ${noNew} رابط بلا جديد، ${failed} فشل.`,
        ),
      );
      return;
    }

    const fresh = (await (await fetch(tendersUrl)).json()) as Tender[];
    setTenders(fresh.map(completeTender));
    setTenderTab("review");
    setExtractionSummary({
      tenders: rows.length,
      images: 0,
      failed,
      firstId: rows[0]?.id ?? 0,
      via: "batch",
      duplicates: totalDupes,
    });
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

  const updateTender = (id: number, field: string, value: string | string[]) => {
    const numericFields = ["categoryId", "entityId", "sourceId", "confidence"];
    const nextValue = Array.isArray(value)
      ? value
      : numericFields.includes(field)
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
        setShowDetailModal(false);
        setEditingTenderId(null);
        setTenderTab("approved");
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
  const missingFieldsFor = (t: Tender) =>
    REQUIRED_FIELDS.filter((f) => !String(t[f.key] ?? "").trim());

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
    if (!showDetailModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (publishWarn) { setPublishWarn(false); return; }
        setShowDetailModal(false);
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
  }, [showDetailModal, publishWarn, selected]);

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
            className={ingestMode === "scheduled" ? "active" : ""}
            onClick={() => setIngestMode("scheduled")}
          >
            <CalendarDays size={15} /> {text(language, "Scheduled", "المجدولة")}
          </button>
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
            avatarUrl={avatarUrl}
            onOpenProfile={() => setIngestMode("profile")}
            onSignOut={signOut}
          />
        </div>
      </header>

      <div className="page-layout">
        <main className="main-content">
          {ingestMode === "scheduled" ? (
            <Scheduled language={language} country={countryCode} />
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
                  <h2>{text(language, "Import tenders from a URL", "استيراد العطاءات من رابط")}</h2>
                  <p>
                    {text(
                      language,
                      "Paste a single tender page or a listing page. Every tender found becomes a review row.",
                      "الصق رابط صفحة عطاء واحد أو صفحة قائمة. كل عطاء يتم العثور عليه يصبح صفاً للمراجعة.",
                    )}
                  </p>
                </div>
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
                    disabled={!tenderUrl.trim() || !sourceId || urlBusy}
                    onClick={importFromUrl}
                  >
                    <Globe2 size={15} />
                    {urlBusy
                      ? text(language, "Reading the page…", "جارٍ قراءة الصفحة…")
                      : text(language, "Extract tenders", "استخراج العطاءات")}
                  </button>
                </div>
                <div className="center-source">
                  <span>tender_source</span>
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
                <div className="url-since">
                  <CalendarDays size={15} />
                  <label htmlFor="since-date">
                    {text(language, "Only tenders published on or after", "فقط العطاءات المنشورة في أو بعد")}
                  </label>
                  <input
                    id="since-date"
                    type="date"
                    value={sinceDate}
                    onChange={(event) => setSinceDate(event.target.value)}
                    title={text(language, "If the newest tender on the page is older than this, nothing is fetched", "إذا كان أحدث عطاء في الصفحة أقدم من هذا التاريخ، لن يتم جلب أي شيء")}
                  />
                  <button
                    type="button"
                    className="url-since-today"
                    onClick={() => setSinceDate(todayISO())}
                  >
                    {text(language, "Today", "اليوم")}
                  </button>
                  {sinceDate ? (
                    <button type="button" className="url-since-clear" onClick={() => setSinceDate("")}>
                      {text(language, "Clear", "مسح")}
                    </button>
                  ) : (
                    <span className="url-since-opt">{text(language, "optional", "اختياري")}</span>
                  )}
                </div>
                <div className="bm-batch">
                  <div className="bm-batch-head">
                    <FileText size={15} />
                    <span>{text(language, "Or run a batch from a bookmarks file", "أو شغّل دفعة من ملف إشارات مرجعية")}</span>
                    <label className="bm-upload">
                      {text(language, "Choose .html", "اختر ملف .html")}
                      <input
                        type="file"
                        accept=".html,.htm,text/html"
                        disabled={queueRunning}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) loadBookmarks(f);
                          e.target.value = "";
                        }}
                      />
                    </label>
                  </div>
                  {queue.length > 0 && (
                    <>
                      <ul className="bm-list">
                        {queue.map((it, i) => (
                          <li
                            key={it.url + i}
                            className={`bm-item bm-${it.status}${i >= queueLimit ? " bm-out" : ""}`}
                          >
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
                            <span className="bm-url" title={it.note || it.url}>
                              {it.url.replace(/^https?:\/\//, "")}
                            </span>
                            <span className="bm-meta">
                              {it.status === "done"
                                ? `+${it.found}`
                                : it.status === "skipped"
                                  ? text(language, "no new", "لا جديد")
                                  : it.status === "failed"
                                    ? text(language, "failed", "فشل")
                                    : ""}
                            </span>
                          </li>
                        ))}
                      </ul>
                      <div className="bm-actions">
                        <label className="bm-limit">
                          {text(language, "First", "أول")}
                          <input
                            type="number"
                            min={1}
                            max={queue.length}
                            value={queueLimit}
                            disabled={queueRunning}
                            onChange={(e) =>
                              setQueueLimit(
                                Math.max(1, Math.min(queue.length, Number(e.target.value) || 1)),
                              )
                            }
                          />
                          {text(language, `of ${queue.length}`, `من ${queue.length}`)}
                        </label>
                        <button
                          className="primary-button"
                          disabled={!sourceId || queueRunning}
                          onClick={runQueue}
                        >
                          <Globe2 size={15} />
                          {queueRunning
                            ? text(language, "Running…", "جارٍ التنفيذ…")
                            : text(language, `Run ${queueLimit} link${queueLimit === 1 ? "" : "s"}`, `تشغيل ${queueLimit} رابط`)}
                        </button>
                        {!queueRunning && (
                          <button className="url-since-clear" onClick={() => setQueue([])}>
                            {text(language, "Clear list", "مسح القائمة")}
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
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
            )}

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
                                {(() => {
                                  const primaryDoc = tender.imageUrl || tender.attachment || tender.attachmentUrls?.[0] || "";
                                  const docCount = (tender.imageUrl || tender.attachment ? 1 : 0) + (tender.attachmentUrls?.length || 0);
                                  return (
                                    <>
                                      {primaryDoc && (
                                        <button
                                          className="row-action row-action--icon"
                                          aria-label={text(language, "View document", "عرض المستند")}
                                          title={text(language, "View document", "عرض المستند")}
                                          onClick={(event) => {
                                            event.stopPropagation();
                                            window.open(primaryDoc, "_blank", "noopener");
                                          }}
                                        >
                                          <FileText size={15} />
                                          {docCount > 1 && <span className="row-action-badge">{docCount}</span>}
                                        </button>
                                      )}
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
                                    </>
                                  );
                                })()}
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

            {(() => {
              const imgSrc = isImageSrc(selected.imageUrl) ? selected.imageUrl! : "";
              const docLinks = Array.from(
                new Set(
                  [
                    ...(selected.attachmentUrls ?? []),
                    selected.attachment,
                    isImageSrc(selected.imageUrl) ? undefined : selected.imageUrl,
                  ].filter((u): u is string => !!u && u !== imgSrc),
                ),
              );
              type ViewKind = "image" | "pdf" | "other";
              const viewItems: { url: string; kind: ViewKind; label: string }[] = [];
              if (imgSrc) viewItems.push({ url: imgSrc, kind: "image", label: text(language, "Source image", "الصورة المصدر") });
              docLinks.forEach((u, i) => {
                viewItems.push({
                  url: u,
                  kind: /\.pdf(\?|#|$)/i.test(u) ? "pdf" : "other",
                  label: u.startsWith("/data/")
                    ? u.split("/").pop() || text(language, "Attached file", "ملف مرفق")
                    : `${text(language, "Spec document", "وثيقة المواصفات")}${docLinks.length > 1 ? " " + (i + 1) : ""}`,
                });
              });
              const active = viewItems[Math.min(viewActiveIndex, Math.max(0, viewItems.length - 1))];
              const hasToolbar = viewItems.length > 0 || !!selected.sourceUrl;

              return (
                <div className={`modal-image ${hasToolbar ? "has-viewer" : ""}`}>
                  {hasToolbar && (
                    <div className="viewer-toolbar" onClick={(e) => e.stopPropagation()}>
                      <div className="viewer-quicklinks">
                        {active && (
                          <a href={active.url} target="_blank" rel="noreferrer" className="viewer-quicklink" title={text(language, "Open in a new tab", "فتح في تبويب جديد")}>
                            <Download size={13} /> {text(language, "Open document", "فتح المستند")}
                          </a>
                        )}
                        {selected.sourceUrl && (
                          <a href={selected.sourceUrl} target="_blank" rel="noreferrer" className="viewer-quicklink viewer-quicklink--muted" title={text(language, "Open the source page", "فتح صفحة المصدر")}>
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
                  )}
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
                      <FileImage size={42} aria-label="No source image" />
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
              );
            })()}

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
                      <input data-field="tndrNameEn" type="text" value={selected.tndrNameEn} onChange={(e) => updateTender(selected.id, "tndrNameEn", e.target.value)} />
                    </div>
                    <div className="edit-field edit-field-wide" dir="rtl">
                      <label>اسم العطاء (عربي)</label>
                      <input data-field="tndrNameAr" type="text" value={selected.tndrNameAr} onChange={(e) => updateTender(selected.id, "tndrNameAr", e.target.value)} />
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
                      <input data-field="entityName" type="text" list="entities-list" value={selected.entityName} onChange={(e) => updateTender(selected.id, "entityName", e.target.value)} />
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
                    <div className="edit-field"><label>{text(language, "Deadline", "الموعد النهائي")}</label><input data-field="deadline" type="text" value={selected.deadline} onChange={(e) => updateTender(selected.id, "deadline", e.target.value)} /></div>
                    <div className="edit-field"><label>{text(language, "Tender price", "سعر العطاء")}</label><input data-field="tenderPrice" type="text" value={selected.tenderPrice} onChange={(e) => updateTender(selected.id, "tenderPrice", e.target.value)} /></div>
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
                    <div className="edit-field edit-field-wide"><label>{text(language, "Description (English)", "الوصف (إنجليزي)")}</label><textarea data-field="descriptionEn" value={selected.descriptionEn ?? ""} onChange={(e) => updateTender(selected.id, "descriptionEn", e.target.value)} /></div>
                    <div className="edit-field edit-field-wide" dir="rtl"><label>الوصف (عربي)</label><textarea data-field="descriptionAr" value={selected.descriptionAr ?? ""} onChange={(e) => updateTender(selected.id, "descriptionAr", e.target.value)} /></div>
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
                    <Field label="notice_type" value={noticeTypeText(language, selected.noticeType)} />
                    <Field label="publish_date" value={selected.publishDate || "—"} />
                    <Field label="deadline" value={selected.deadline || "—"} />
                    <Field label="tender_price" value={selected.tenderPrice || "—"} />
                    <Field label="category_id" value={`${selected.categoryId} · ${getCategoryLabel(selected.categoryId, language)}`} />
                    <Field label="source" value={selected.sourceName || sourceLabel(selected.sourceId) || "—"} />
                    {selected.sourceUrl && (
                      <div>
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
                    <Field label="qualifications" value={selected.qualifications || "—"} />
                    <Field label="submission_location" value={selected.submissionLocation || "—"} />
                    <Field label="description_en" value={selected.descriptionEn || "—"} />
                    <Field label="description_ar" value={selected.descriptionAr || "—"} />
                    <Field label="uploaded_at" value={formatUploadDate(selected.uploadedAt)} />
                  </>
                )}
              </div>

              {/* Supplementary attachments — separate from the auto-extracted
                  source image/doc above. Drag files in, or Ctrl+U. */}
              <div
                className={`attach-zone${attachDrag ? " attach-zone--over" : ""}`}
                onDragOver={(e) => { e.preventDefault(); setAttachDrag(true); }}
                onDragLeave={() => setAttachDrag(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setAttachDrag(false);
                  if (e.dataTransfer.files.length) uploadAttachments(e.dataTransfer.files);
                }}
              >
                <div className="attach-zone-head">
                  <Paperclip size={13} />
                  <span>{text(language, "Attachments", "المرفقات")}</span>
                  <button type="button" className="attach-add" onClick={() => attachInputRef.current?.click()} disabled={attachBusy}>
                    {attachBusy ? <Loader size={12} className="spin" /> : <FilePlus2 size={12} />}
                    {text(language, "Add file", "إضافة ملف")}
                  </button>
                  <input
                    ref={attachInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,application/pdf"
                    multiple
                    hidden
                    onChange={(e) => { if (e.target.files?.length) uploadAttachments(e.target.files); e.target.value = ""; }}
                  />
                </div>
                {(selected.attachmentUrls ?? []).length > 0 ? (
                  <ul className="attach-chips">
                    {(selected.attachmentUrls ?? []).map((u) => (
                      <li key={u} className="attach-chip">
                        <a href={u} target="_blank" rel="noreferrer" dir="ltr">{u.split("/").pop()}</a>
                        <button type="button" onClick={() => removeAttachment(u)} title={text(language, "Remove", "إزالة")}>
                          <X size={11} />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="attach-hint">
                    {text(language, "Drop PDF/PNG/JPG files here, or press Ctrl+U", "أفلت ملفات PDF أو PNG أو JPG هنا، أو اضغط Ctrl+U")}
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
                {(() => {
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
          </div>
        </div>
      )}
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
                      "Fill each one, or mark it N/A if it doesn't apply to this tender:",
                      "املأ كل حقل، أو اضغط \"غير مطلوب\" إن كان لا ينطبق على هذا العطاء:",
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
                      <button
                        type="button"
                        className="field-waive"
                        onClick={() => updateTender(selected.id, f.key as string, "N/A")}
                      >
                        {text(language, "Mark N/A", "غير مطلوب")}
                      </button>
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

function Root() {
  const [authed, setAuthed] = useState(() => !!getToken());
  return authed ? <App /> : <Login onAuth={() => setAuthed(true)} />;
}

createRoot(document.getElementById("root")!).render(<Root />);
