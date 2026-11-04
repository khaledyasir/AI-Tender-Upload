import { useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, Flag, Loader } from "lucide-react";
import { friendlyError, problemText, text } from "./lib";
import "./dialogs.css";

type Lang = "en" | "ar";

// Why a tender is reported. The keys are what the server stores (FLAG_REASONS in server/index.mjs).
export const FLAG_REASONS: { key: string; en: string; ar: string }[] = [
  { key: "wrong_data", en: "Wrong data (name, entity, price...)", ar: "بيانات خاطئة (الاسم، الجهة، السعر...)" },
  { key: "wrong_date", en: "Wrong publish date or deadline", ar: "تاريخ نشر أو إغلاق خاطئ" },
  { key: "not_a_tender", en: "Not a tender (news, job, page name...)", ar: "ليس عطاءً (خبر، وظيفة، اسم صفحة...)" },
  { key: "duplicate", en: "Duplicate of another tender", ar: "مكرر لعطاء آخر" },
  { key: "missed_tender", en: "Another tender on that page was missed", ar: "عطاء آخر في الصفحة لم يُسحب" },
  { key: "wrong_attachment", en: "Wrong picture or attachment", ar: "صورة أو مرفق خاطئ" },
  { key: "other", en: "Something else", ar: "شيء آخر" },
];
export const flagReasonLabel = (key: string, language: Lang) => {
  const r = FLAG_REASONS.find((x) => x.key === key) ?? FLAG_REASONS[FLAG_REASONS.length - 1];
  return text(language, r.en, r.ar);
};

/** A small flag on a saved tender: report that it was pulled wrong. The admin sees it, with the run's log, in "Flagged cases". */
export function FlagButton({ tenderId, language, className = "" }: { tenderId: number; language: Lang; className?: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("wrong_data");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const tr = (en: string, ar: string) => text(language, en, ar);

  const send = async () => {
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/tender-flags", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tenderId, reason, note }) });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || problemText(res.status, undefined, language));
      }
      setSent(true); setNote("");
      setTimeout(() => { setOpen(false); }, 1100);
    } catch (e) {
      setError(friendlyError(e, language));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className={`rv-trash rv-flag${sent ? " on" : ""} ${className}`} onClick={() => { setSent(false); setError(""); setOpen(true); }} title={tr("Report this tender as pulled wrong", "الإبلاغ عن أن هذا العطاء سُحب بشكل خاطئ")}>
        <Flag size={15} />
      </button>
      {open && createPortal(
        <div className="dlg-backdrop" dir={language === "ar" ? "rtl" : "ltr"} onMouseDown={() => !busy && setOpen(false)} onKeyDown={(e) => { if (e.key === "Escape" && !busy) setOpen(false); }}>
          <div className="dlg flag-dlg" role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
            <span className="dlg-ico warn"><Flag size={24} /></span>
            <p>{tr("What is wrong with this tender?", "ما المشكلة في هذا العطاء؟")}</p>
            <select className="dlg-input flag-select" value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy || sent}>
              {FLAG_REASONS.map((r) => <option key={r.key} value={r.key}>{text(language, r.en, r.ar)}</option>)}
            </select>
            <textarea className="dlg-input flag-note" rows={3} maxLength={2000} placeholder={tr("What should it have been? (optional)", "ماذا كان يجب أن يكون؟ (اختياري)")} value={note} onChange={(e) => setNote(e.target.value)} disabled={busy || sent} />
            {error && <span className="flag-error">{error}</span>}
            {sent && <span className="flag-sent"><CheckCircle2 size={15} /> {tr("Reported. Thank you.", "تم الإبلاغ. شكراً.")}</span>}
            <div className="dlg-actions">
              <button type="button" className="dlg-cancel" onClick={() => setOpen(false)} disabled={busy}>{tr("Close", "إغلاق")}</button>
              <button type="button" className="dlg-ok" onClick={send} disabled={busy || sent}>
                {busy ? <Loader size={14} className="spin" /> : tr("Report", "إبلاغ")}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
