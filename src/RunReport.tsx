import { useState } from "react";
import {
  AlertCircle, ArrowRight, CheckCircle2, ChevronDown, ChevronUp, Clock, Copy, Eye, FileText, Globe2, Image as ImageIcon, RotateCcw, X,
} from "lucide-react";
import { text } from "./lib";

export type RunReportEntry = {
  label: string; // link URL or image file name
  status: "done" | "failed" | "skipped";
  reason: string;
  found: number;
  saved: number;
  durationMs: number;
  viewUrl?: string; // image runs: a local copy of the file so a failed one can be looked at
  viewKind?: "image" | "pdf";
};

export type RunReportData = {
  via: "batch" | "image";
  added: number; // new tenders saved
  checked: number; // links / images processed
  noNew: number; // links with nothing new
  failed: number;
  duplicates: number; // already on file
  durationMs: number;
  stopped?: boolean;
  ids: number[]; // saved tender ids, drives the Review tab's "This run" filter
  entries: RunReportEntry[];
};

const fmtTime = (ms: number) => (ms >= 60000 ? `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s` : `${(ms / 1000).toFixed(1)}s`);

/** End-of-run summary for the data-entry person. Closing it (either button) moves on to Review. */
export function RunReport({ report, language, onClose, onRerunFailed }: {
  report: RunReportData;
  language: "en" | "ar";
  onClose: () => void;
  onRerunFailed?: () => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null); // key of the row whose file is open
  const isImage = report.via === "image";
  const failed = report.entries.filter((e) => e.status === "failed");
  const rest = report.entries.filter((e) => e.status !== "failed");
  const unit = isImage ? text(language, "images", "صور") : text(language, "links", "روابط");
  const headline = report.added
    ? text(
        language,
        `${report.added} new tender${report.added === 1 ? "" : "s"} ready for review`,
        `${report.added} عطاء جديد جاهز للمراجعة`,
      )
    : text(language, "No new tenders this time", "لا عطاءات جديدة هذه المرة");
  const sub = report.stopped
    ? text(language, "You stopped the run early, everything found before that is saved.", "أوقفت التشغيل مبكراً، كل ما وُجد قبل ذلك محفوظ.")
    : report.failed
      ? text(language, `${report.failed} of ${report.checked} ${unit} had a problem, details below.`, `${report.failed} من ${report.checked} ${unit} واجهت مشكلة، التفاصيل أدناه.`)
      : report.added
        ? text(language, "Everything was checked without problems.", "تم فحص كل شيء دون مشاكل.")
        : text(language, "Nothing new was found, the pages may simply have no new tenders.", "لم يُعثر على جديد، قد لا تحتوي الصفحات على عطاءات جديدة.");

  const copyFailed = () => {
    const body = failed.map((e) => `${e.label}\t${e.reason}`).join("\n");
    navigator.clipboard?.writeText(body).catch(() => {});
  };

  const row = (e: RunReportEntry, i: number) => (
    <li key={e.label + i} className={`rr-row rr-${e.status}`}>
      <span className="rr-ico">
        {e.status === "done" ? <CheckCircle2 size={14} /> : e.status === "failed" ? <AlertCircle size={14} /> : <ArrowRight size={14} />}
      </span>
      <div className="rr-main">
        {/^https?:/i.test(e.label)
          ? <a href={e.label} target="_blank" rel="noreferrer" dir="ltr">{e.label.replace(/^https?:\/\//, "")}</a>
          : <span dir="auto">{e.label}</span>}
        {e.reason && <small>{e.reason}</small>}
      </div>
      <span className="rr-num">{e.status === "done" ? `+${e.saved}` : e.status === "skipped" ? text(language, "no new", "لا جديد") : text(language, "failed", "فشل")}</span>
      {e.durationMs > 0 && <span className="rr-time"><Clock size={10} /> {fmtTime(e.durationMs)}</span>}
      {e.viewUrl && (
        <button type="button" className="rr-view" aria-expanded={viewing === e.label + i} onClick={() => setViewing(viewing === e.label + i ? null : e.label + i)}>
          <Eye size={13} /> {viewing === e.label + i ? text(language, "Hide", "إخفاء") : e.viewKind === "pdf" ? text(language, "View file", "عرض الملف") : text(language, "View image", "عرض الصورة")}
        </button>
      )}
      {e.viewUrl && viewing === e.label + i && (
        <div className="rr-preview">
          {e.viewKind === "pdf"
            ? <iframe src={e.viewUrl} title={e.label} />
            : <a href={e.viewUrl} target="_blank" rel="noreferrer" title={text(language, "Open full size in a new tab", "فتح بالحجم الكامل في تبويب جديد")}><img src={e.viewUrl} alt={e.label} /></a>}
        </div>
      )}
    </li>
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="run-report" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <button className="close-button" onClick={onClose} aria-label={text(language, "Close", "إغلاق")}><X size={19} /></button>
        <div className={`rr-head ${report.added ? "ok" : "none"}`}>
          <div className="rr-badge">{report.added ? <CheckCircle2 size={30} /> : <AlertCircle size={30} />}</div>
          <div>
            <h2>{headline}</h2>
            <p>{sub}</p>
          </div>
        </div>

        <div className="rr-tiles">
          <div className="rr-tile t-added"><strong>{report.added}</strong><span>{text(language, "Tenders added", "عطاءات مضافة")}</span></div>
          <div className="rr-tile">{isImage ? <ImageIcon size={15} /> : <Globe2 size={15} />}<strong>{report.checked}</strong><span>{isImage ? text(language, "Images read", "صور مقروءة") : text(language, "Links checked", "روابط مفحوصة")}</span></div>
          <div className="rr-tile"><strong>{report.noNew}</strong><span>{text(language, "Nothing new", "بلا جديد")}</span></div>
          <div className={`rr-tile${report.failed ? " t-failed" : ""}`}><strong>{report.failed}</strong><span>{text(language, "Failed", "فاشلة")}</span></div>
          <div className="rr-tile"><strong>{report.duplicates}</strong><span>{text(language, "Already on file", "موجودة مسبقاً")}</span></div>
          <div className="rr-tile"><Clock size={15} /><strong>{fmtTime(report.durationMs)}</strong><span>{text(language, "Time taken", "الوقت المستغرق")}</span></div>
        </div>

        {failed.length > 0 && (
          <section className="rr-section rr-section--failed">
            <div className="rr-section-head">
              <AlertCircle size={15} />
              <strong>{text(language, `Needs your attention (${failed.length})`, `يحتاج انتباهك (${failed.length})`)}</strong>
              <button type="button" onClick={copyFailed} title={text(language, "Copy failed links and reasons", "نسخ الروابط الفاشلة وأسبابها")}><Copy size={12} /> {text(language, "Copy", "نسخ")}</button>
              {onRerunFailed && !isImage && (
                <button type="button" className="rr-rerun" onClick={onRerunFailed}><RotateCcw size={12} /> {text(language, "Re-run failed", "إعادة تشغيل الفاشلة")}</button>
              )}
            </div>
            <ul className="rr-list">{failed.map(row)}</ul>
          </section>
        )}

        {rest.length > 0 && (
          <section className="rr-section">
            <button type="button" className="rr-toggle" onClick={() => setShowAll(!showAll)}>
              <FileText size={14} /> {text(language, `All results (${rest.length})`, `كل النتائج (${rest.length})`)}
              {showAll ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {showAll && <ul className="rr-list">{rest.map(row)}</ul>}
          </section>
        )}

        <div className="rr-actions">
          <button className="primary-button" onClick={onClose}>
            {report.added
              ? <>{text(language, "Review tenders", "مراجعة العطاءات")} <ArrowRight size={15} /></>
              : text(language, "Close", "إغلاق")}
          </button>
        </div>
      </div>
    </div>
  );
}
