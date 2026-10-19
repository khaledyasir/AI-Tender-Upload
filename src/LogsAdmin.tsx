import { useEffect, useState } from "react";
import { Download, FileText } from "lucide-react";
import { text, problemText } from "./lib";

type LogFile = { name: string; bytes: number; modified: string };

// Admin: every scrape / batch run log kept on the server, downloadable as-is.
export function LogsAdmin({ language }: { language: "en" | "ar" }) {
  const [logs, setLogs] = useState<LogFile[]>([]);
  const [retention, setRetention] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/run-logs")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(problemText(r.status, undefined, language)))))
      .then((d: { logs: LogFile[]; retentionDays: number }) => { setLogs(d.logs); setRetention(d.retentionDays); })
      .catch((e) => setError(e.message));
  }, []);

  // The app authenticates fetch() with a bearer token, so a plain <a href> can't download, go through a blob.
  const download = async (name: string) => {
    const res = await fetch(`/api/run-logs/${encodeURIComponent(name)}`);
    if (!res.ok) return setError(problemText(res.status, undefined, language));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await res.blob());
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <section className="table-panel">
      <div className="wl-head">
        <h2>{text(language, "Run logs", "سجلات التشغيل")}</h2>
      </div>
      <p className="profile-note">
        {text(
          language,
          retention ? `Every scrape and batch run is saved on the server; files older than ${retention} days are deleted.` : "Every scrape and batch run is saved on the server and kept until deleted manually.",
          retention ? `يُحفظ سجل كل تشغيل على الخادم، وتُحذف الملفات الأقدم من ${retention} يوماً.` : "يُحفظ سجل كل تشغيل على الخادم ويبقى حتى يُحذف يدوياً.",
        )}
      </p>
      {error && <p className="wl-parsed">{error}</p>}
      {!logs.length ? (
        <div className="empty-state">{text(language, "No logs yet.", "لا توجد سجلات بعد.")}</div>
      ) : (
        <table className="wl-table">
          <thead>
            <tr>
              <th>{text(language, "File", "الملف")}</th>
              <th>{text(language, "Last written", "آخر تعديل")}</th>
              <th>{text(language, "Size", "الحجم")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {logs.map((l) => (
              <tr key={l.name}>
                <td dir="ltr"><FileText size={13} /> {l.name}</td>
                <td dir="ltr">{l.modified.slice(0, 19).replace("T", " ")}</td>
                <td dir="ltr">{(l.bytes / 1024).toFixed(1)} KB</td>
                <td>
                  <button type="button" className="ghost-button" onClick={() => download(l.name)}>
                    <Download size={14} /> {text(language, "Download", "تنزيل")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
