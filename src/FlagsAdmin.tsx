import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarRange, CheckCircle2, Download, ExternalLink, FileText, Flag, Loader, RotateCcw, ScrollText, Trash2, X } from "lucide-react";
import { friendlyError, problemText, text } from "./lib";
import { askConfirm } from "./dialogs";
import { flagReasonLabel } from "./FlagButton";

type Lang = "en" | "ar";
type Flag = {
  id: number; tenderId: number; tenderExists: boolean; reason: string; note: string; flaggedBy: string; flaggedAt: string;
  status: "open" | "resolved"; resolvedBy: string; resolvedAt: string; country: string; tenderNumber: string; title: string;
  sourceUrl: string; runLog: string; runDates: string; logExists: boolean; pulled: Record<string, unknown>;
};

const stamp = (iso: string) => (iso ? iso.slice(0, 16).replace("T", " ") : "");
const safeHref = (u: string) => { try { const x = new URL(u); return x.protocol === "http:" || x.protocol === "https:" ? x.href : ""; } catch { return ""; } };

/** The log file as text, with the lines about one link marked and the view scrolled to the first of them. */
function LogViewer({ name, focusUrl, language, onClose }: { name: string; focusUrl: string; language: Lang; onClose: () => void }) {
  const [body, setBody] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch(`/api/run-logs/${encodeURIComponent(name)}?view=1`)
      .then(async (r) => { if (!r.ok) throw new Error(problemText(r.status, undefined, language)); return r.text(); })
      .then(setBody)
      .catch((e) => setError(friendlyError(e, language)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);
  const lines = useMemo(() => (body ?? "").split("\n"), [body]);
  const hit = (l: string) => !!focusUrl && l.includes(focusUrl);
  const first = lines.findIndex(hit);
  useEffect(() => { if (body && first >= 0) document.getElementById("flag-log-first")?.scrollIntoView({ block: "center" }); }, [body, first]);
  const matches = lines.filter(hit).length;
  return createPortal(
    <div className="dlg-backdrop" dir="ltr" onMouseDown={onClose} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="flag-log" role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flag-log-head">
          <strong><FileText size={14} /> {name}</strong>
          {focusUrl && <span>{matches ? text(language, `${matches} line(s) mention this link (highlighted)`, `${matches} سطر يذكر هذا الرابط (مظلل)`) : text(language, "This link is not mentioned in the file", "هذا الرابط غير مذكور في الملف")}</span>}
          <button type="button" className="ghost-button" onClick={onClose}><X size={14} /> {text(language, "Close", "إغلاق")}</button>
        </div>
        {error ? <p className="wl-parsed">{error}</p> : body === null ? <p className="flag-log-wait"><Loader size={14} className="spin" /></p> : (
          <pre className="flag-log-body">{lines.map((l, i) => <div key={i} id={i === first ? "flag-log-first" : undefined} className={hit(l) ? "hit" : ""}>{l || " "}</div>)}</pre>
        )}
      </div>
    </div>,
    document.body,
  );
}

/**
 * Admin: tenders people reported as pulled wrong. Grouped by the run's log file, then by the dates that run was limited to,
 * each case with the link it came from and a one-click view of the log (marked at that link) to find the cause in the code.
 */
export function FlagsAdmin({ language }: { language: Lang }) {
  const [flags, setFlags] = useState<Flag[] | null>(null);
  const [status, setStatus] = useState<"open" | "resolved" | "all">("open");
  const [error, setError] = useState("");
  const [viewer, setViewer] = useState<{ name: string; url: string } | null>(null);
  const tr = (en: string, ar: string) => text(language, en, ar);

  const load = useCallback(async () => {
    setError("");
    try {
      const r = await fetch(`/api/tender-flags?status=${status}`);
      if (!r.ok) throw new Error(problemText(r.status, undefined, language));
      setFlags(((await r.json()) as { flags: Flag[] }).flags);
    } catch (e) {
      setError(friendlyError(e, language));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);
  useEffect(() => { load(); }, [load]);

  // log file -> dates used -> cases (newest group first)
  const groups = useMemo(() => {
    const byLog = new Map<string, Map<string, Flag[]>>();
    for (const f of flags ?? []) {
      const log = f.runLog || "";
      const dates = byLog.get(log) ?? new Map<string, Flag[]>();
      dates.set(f.runDates || "", [...(dates.get(f.runDates || "") ?? []), f]);
      byLog.set(log, dates);
    }
    return [...byLog.entries()].map(([log, dates]) => ({ log, dates: [...dates.entries()].map(([d, items]) => ({ d, items })) }));
  }, [flags]);

  const download = async (name: string) => {
    const res = await fetch(`/api/run-logs/${encodeURIComponent(name)}`);
    if (!res.ok) return setError(problemText(res.status, undefined, language));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await res.blob());
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const setFlagStatus = async (f: Flag, next: "open" | "resolved") => {
    const r = await fetch(`/api/tender-flags/${f.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: next }) });
    if (!r.ok) return setError(problemText(r.status, undefined, language));
    load();
  };
  const remove = async (f: Flag) => {
    if (!(await askConfirm(tr("Delete this report?", "حذف هذا البلاغ؟"), true))) return;
    const r = await fetch(`/api/tender-flags/${f.id}`, { method: "DELETE" });
    if (!r.ok) return setError(problemText(r.status, undefined, language));
    load();
  };

  return (
    <section className="table-panel">
      <div className="wl-head">
        <h2><Flag size={15} /> {tr("Flagged cases", "الحالات المُبلَّغ عنها")} {flags ? `(${flags.length})` : ""}</h2>
        <div className="flag-filter">
          {(["open", "resolved", "all"] as const).map((s) => (
            <button key={s} type="button" className={`ghost-button${status === s ? " flag-on" : ""}`} onClick={() => setStatus(s)}>
              {s === "open" ? tr("Open", "مفتوحة") : s === "resolved" ? tr("Resolved", "تمت المعالجة") : tr("All", "الكل")}
            </button>
          ))}
        </div>
      </div>
      <p className="profile-note">
        {tr(
          "Tenders that were reported as pulled wrong. Each case sits under the log file of the run that pulled it and the dates that run used; open the log to see what happened at that link.",
          "عطاءات تم الإبلاغ عن أنها سُحبت بشكل خاطئ. تظهر كل حالة تحت ملف سجل التشغيل الذي سحبها والتواريخ التي استخدمها؛ افتح السجل لترى ما حدث عند ذلك الرابط.",
        )}
      </p>
      {error && <p className="wl-parsed">{error}</p>}
      {flags === null && !error ? <div className="empty-state"><Loader size={16} className="spin" /></div> : !groups.length ? (
        <div className="empty-state">{tr("No flagged cases.", "لا توجد حالات.")}</div>
      ) : (
        <div className="flag-groups">
          {groups.map((g) => (
            <div className="flag-group" key={g.log || "(none)"}>
              <div className="flag-group-head">
                <strong dir="ltr"><ScrollText size={14} /> {g.log || tr("No log (uploaded file or older tender)", "بدون سجل (ملف مرفوع أو عطاء أقدم)")}</strong>
                {g.log && (
                  <span className="flag-actions">
                    <button type="button" className="ghost-button" onClick={() => setViewer({ name: g.log, url: "" })}><FileText size={13} /> {tr("View log", "عرض السجل")}</button>
                    <button type="button" className="ghost-button" onClick={() => download(g.log)}><Download size={13} /> {tr("Download", "تنزيل")}</button>
                  </span>
                )}
              </div>
              {g.dates.map((dg) => (
                <div className="flag-dates" key={dg.d || "(none)"}>
                  <div className="flag-dates-head"><CalendarRange size={13} /> {dg.d ? <>{tr("Dates used", "التواريخ المستخدمة")}: <bdi dir="ltr">{dg.d}</bdi></> : tr("No date range was set", "لم يُحدد نطاق تواريخ")} · <bdi dir="ltr">{dg.items.length}</bdi></div>
                  {dg.items.map((f) => (
                    <article className={`flag-case${f.status === "resolved" ? " done" : ""}`} key={f.id}>
                      <div className="flag-case-main">
                        <strong className="flag-title">{f.title || tr("(untitled)", "(بلا عنوان)")}</strong>
                        <span className="flag-meta" dir="ltr">
                          {f.country}{f.tenderNumber ? ` · ${f.tenderNumber}` : ""}{f.tenderExists ? ` · #${f.tenderId}` : ` · ${tr("deleted", "محذوف")}`}
                        </span>
                        <span className="flag-reason">{flagReasonLabel(f.reason, language)}</span>
                        {f.note && <p className="flag-note-text">{f.note}</p>}
                        <span className="flag-meta">{f.flaggedBy} · {stamp(f.flaggedAt)}{f.status === "resolved" ? ` · ${tr("resolved by", "عولج بواسطة")} ${f.resolvedBy}` : ""}</span>
                      </div>
                      <div className="flag-case-actions">
                        {safeHref(f.sourceUrl) && (
                          <a className="ghost-button" href={safeHref(f.sourceUrl)} target="_blank" rel="noreferrer" title={f.sourceUrl}><ExternalLink size={13} /> {tr("Open link", "فتح الرابط")}</a>
                        )}
                        {f.runLog && f.logExists && (
                          <button type="button" className="ghost-button" onClick={() => setViewer({ name: f.runLog, url: f.sourceUrl })}><ScrollText size={13} /> {tr("Log at this link", "السجل عند هذا الرابط")}</button>
                        )}
                        {f.runLog && !f.logExists && <span className="flag-meta">{tr("log file deleted", "ملف السجل محذوف")}</span>}
                        {f.status === "open"
                          ? <button type="button" className="ghost-button" onClick={() => setFlagStatus(f, "resolved")}><CheckCircle2 size={13} /> {tr("Resolved", "تمت المعالجة")}</button>
                          : <button type="button" className="ghost-button" onClick={() => setFlagStatus(f, "open")}><RotateCcw size={13} /> {tr("Reopen", "إعادة فتح")}</button>}
                        <button type="button" className="ghost-button flag-del" onClick={() => remove(f)} title={tr("Delete this report", "حذف البلاغ")}><Trash2 size={13} /></button>
                      </div>
                    </article>
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {viewer && <LogViewer name={viewer.name} focusUrl={viewer.url} language={language} onClose={() => setViewer(null)} />}
    </section>
  );
}
