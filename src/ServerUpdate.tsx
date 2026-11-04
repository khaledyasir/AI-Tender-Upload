import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Download, GitBranch, Loader, RefreshCw } from "lucide-react";
import { friendlyError, problemText, text } from "./lib";
import { askConfirm } from "./dialogs";

type Lang = "en" | "ar";
type Status = {
  available: boolean; reason?: string; commit?: string; branch?: string; subject?: string; behind?: number | null;
  changedFiles?: string[]; hooksOn?: boolean; running?: boolean; startedAt?: string; by?: string; log?: { name: string; tail: string } | null;
};

/**
 * Admin: update the server from the website (git pull on the app folder). The repo's post-merge hook then installs changed
 * packages, rebuilds the UI and restarts the app, which drops this page's connection for a moment; the page keeps asking until
 * the server answers again and then shows how it went.
 */
export function ServerUpdate({ language }: { language: Lang }) {
  const [st, setSt] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [waiting, setWaiting] = useState(false); // an update was started, follow it until it is over
  const [down, setDown] = useState(false); // the server is restarting
  const timer = useRef<number | null>(null);
  const tr = (en: string, ar: string) => text(language, en, ar);

  const load = useCallback(async (check = false) => {
    try {
      const r = await fetch(`/api/admin/update${check ? "?check=1" : ""}`);
      if (!r.ok) throw new Error(problemText(r.status, undefined, language));
      setSt((await r.json()) as Status);
      setDown(false);
      return true;
    } catch (e) {
      if (waiting) setDown(true); else setError(friendlyError(e, language));
      return false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  // while an update runs: ask every 3 s, until it is no longer running (and the server answers)
  useEffect(() => {
    if (!waiting) return;
    timer.current = window.setInterval(async () => {
      const ok = await load();
      if (ok && !stRef.current?.running) { setWaiting(false); load(true); }
    }, 3000);
    return () => { if (timer.current) clearInterval(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);
  const stRef = useRef<Status | null>(null);
  stRef.current = st;

  const check = async () => { setBusy(true); setError(""); await load(true); setBusy(false); };
  const start = async () => {
    if (!(await askConfirm(tr("Update the server now? The website restarts when it finishes, so it can be unavailable for a minute or two.", "تحديث الخادم الآن؟ سيُعاد تشغيل الموقع عند الانتهاء وقد يتوقف لدقيقة أو دقيقتين.")))) return;
    setBusy(true); setError("");
    try {
      const r = await fetch("/api/admin/update", { method: "POST" });
      const d = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(d.error || problemText(r.status, undefined, language));
      setWaiting(true);
      await load();
    } catch (e) {
      setError(friendlyError(e, language));
    } finally {
      setBusy(false);
    }
  };

  const running = !!st?.running || waiting;
  return (
    <section className="table-panel">
      <div className="wl-head">
        <h2><GitBranch size={15} /> {tr("Update the server", "تحديث الخادم")}</h2>
      </div>
      <p className="profile-note">
        {tr("Pulls the newest code from GitHub onto the server. Packages are installed, the site rebuilt and the app restarted automatically.", "يسحب أحدث نسخة من الكود من GitHub إلى الخادم. تُثبَّت الحزم ويُعاد بناء الموقع وتشغيل التطبيق تلقائياً.")}
      </p>
      {error && <p className="wl-parsed">{error}</p>}
      {st && !st.available && <p className="wl-parsed">{st.reason}</p>}
      {st?.available && (
        <div className="upd-body">
          <div className="upd-line" dir="ltr">
            <strong>{st.commit}</strong> <span>({st.branch})</span> <span className="upd-subject">{(st.subject || "").slice(0, 120)}</span>
          </div>
          <div className="upd-line">
            {st.behind == null ? <span>{tr("Press “Check” to see whether there is something new.", "اضغط «تحقق» لمعرفة إن كان هناك جديد.")}</span>
              : st.behind > 0 ? <span className="upd-new"><Download size={14} /> {tr(`${st.behind} new update(s) waiting on GitHub`, `${st.behind} تحديث جديد بانتظارك على GitHub`)}</span>
              : <span className="upd-ok"><CheckCircle2 size={14} /> {tr("Up to date", "محدّث")}</span>}
          </div>
          {!!st.changedFiles?.length && (
            <p className="wl-parsed" dir="ltr"><AlertCircle size={13} /> {tr("Local changes on the server block an update:", "تعديلات محلية على الخادم تمنع التحديث:")} {st.changedFiles.join(" ; ")}</p>
          )}
          {st.hooksOn === false && (
            <p className="wl-parsed"><AlertCircle size={13} /> {tr("The update hook is not switched on on this server (run “npm install” there once). Until then an update only copies the code: it will not install packages, rebuild or restart.", "خطّاف التحديث غير مفعّل على هذا الخادم (شغّل «npm install» هناك مرة واحدة). إلى ذلك الحين سيقتصر التحديث على نسخ الكود دون تثبيت الحزم أو إعادة البناء أو إعادة التشغيل.")}</p>
          )}
          <div className="upd-actions">
            <button type="button" className="ghost-button" onClick={check} disabled={busy || running}><RefreshCw size={14} className={busy ? "spin" : ""} /> {tr("Check", "تحقق")}</button>
            <button type="button" className="primary-button upd-go" onClick={start} disabled={busy || running || !!st.changedFiles?.length}>
              {running ? <><Loader size={14} className="spin" /> {tr("Updating...", "جارٍ التحديث...")}</> : <><GitBranch size={14} /> {tr("Update now", "حدّث الآن")}</>}
            </button>
          </div>
          {down && <p className="wl-parsed">{tr("The server is restarting, this page will continue by itself...", "الخادم يُعاد تشغيله، ستكمل هذه الصفحة تلقائياً...")}</p>}
          {st.log && (
            <div className="upd-log">
              <div className="flag-meta" dir="ltr">{st.log.name}{st.by ? ` · ${st.by}` : ""}{st.running ? ` · ${tr("running", "قيد التشغيل")}` : ""}</div>
              <pre dir="ltr">{st.log.tail || "…"}</pre>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
