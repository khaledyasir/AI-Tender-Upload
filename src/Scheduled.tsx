import { useEffect, useRef, useState } from "react";
import { AlertCircle, Loader, CheckCircle2, CalendarDays, Plus, X, Play, Pause, Zap } from "lucide-react";
import { text } from "./lib";

type Lang = "en" | "ar";

interface ScrapeRun {
  id: number;
  watchlistName: string;
  startedAt: string;
  finishedAt: string | null;
  running: boolean;
  linksTotal: number;
  linksDone: number;
  newCount: number;
  updatedCount: number;
  skippedCount: number;
  failedCount: number;
  errors: { url: string; error: string }[];
}
interface Watchlist {
  id: number;
  active: boolean;
  urls: string[];
}

// Social pages don't list machine-readable tenders — keep them on the manual /
// image-upload flow, so drop them when importing a bookmarks file.
const SOCIAL_RE =
  /(facebook\.com|fb\.com|instagram\.com|twitter\.com|\bx\.com|t\.me|linkedin\.com|youtube\.com|tiktok\.com)/i;

function parseUrls(raw: string): { urls: string[]; social: number } {
  let hrefs: string[] = [];
  if (/<a\s/i.test(raw)) {
    const doc = new DOMParser().parseFromString(raw, "text/html");
    hrefs = Array.from(doc.querySelectorAll("a[href]")).map((a) => a.getAttribute("href") || "");
  } else {
    hrefs = raw.split(/\s+/);
  }
  const seen = new Set<string>();
  const urls: string[] = [];
  let social = 0;
  for (const h of hrefs) {
    const u = h.trim();
    if (!/^https?:\/\//i.test(u) || seen.has(u)) continue;
    seen.add(u);
    if (SOCIAL_RE.test(u)) { social++; continue; }
    urls.push(u);
  }
  return { urls, social };
}

export function Scheduled({ language, country }: { language: Lang; country: string }) {
  const [runs, setRuns] = useState<ScrapeRun[]>([]);
  const [lists, setLists] = useState<Watchlist[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [urlText, setUrlText] = useState("");
  const [parsed, setParsed] = useState<{ urls: string[]; social: number } | null>(null);
  const [addMsg, setAddMsg] = useState("");
  const timer = useRef<number | undefined>(undefined);

  const load = async () => {
    try {
      const [r, l] = await Promise.all([
        fetch(`/api/scrape-runs?country=${country}&limit=20`).then((x) => x.json()),
        fetch(`/api/watchlists?country=${country}`).then((x) => x.json()),
      ]);
      setRuns(Array.isArray(r) ? r : []);
      setLists(Array.isArray(l) ? l : []);
      setError("");
    } catch {
      setError(text(language, "Could not load the schedule.", "تعذّر تحميل الجدول."));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    load();
    return () => window.clearInterval(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [country]);

  const anyRunning = runs.some((r) => r.running);
  useEffect(() => {
    window.clearInterval(timer.current);
    if (anyRunning) timer.current = window.setInterval(load, 5000);
    return () => window.clearInterval(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anyRunning]);

  const links = [...new Set(lists.flatMap((w) => w.urls))];
  const active = lists.some((w) => w.active);
  const running = runs.find((r) => r.running);
  const lastDone = runs.find((r) => !r.running);
  const fmt = (d: string) => new Date(d).toLocaleString();

  const reparse = (t: string) => {
    setUrlText(t);
    setParsed(t.trim() ? parseUrls(t) : null);
  };
  const onFile = async (f: File) => reparse(await f.text());

  const post = (path: string, body: unknown) =>
    fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  const addLinks = async () => {
    if (!parsed?.urls.length) return;
    setBusy(true);
    setAddMsg("");
    try {
      const res = await post("/api/watchlists/append", { country, urls: parsed.urls });
      const d = (await res.json().catch(() => ({}))) as { added?: number; duplicates?: number };
      if (!res.ok) throw new Error();
      setAddMsg(
        text(
          language,
          `Added ${d.added ?? 0}${d.duplicates ? `, ${d.duplicates} already there` : ""}${parsed.social ? `, ${parsed.social} social skipped` : ""}.`,
          `أُضيف ${d.added ?? 0}${d.duplicates ? `، ${d.duplicates} موجود مسبقاً` : ""}${parsed.social ? `، تجاهل ${parsed.social} تواصل` : ""}.`,
        ),
      );
      setUrlText("");
      setParsed(null);
      await load();
    } catch {
      setAddMsg(text(language, "Could not add the links.", "تعذّرت إضافة الروابط."));
    } finally {
      setBusy(false);
    }
  };

  const removeLink = async (url: string) => {
    setLists((ls) => ls.map((w) => ({ ...w, urls: w.urls.filter((u) => u !== url) })));
    await post("/api/watchlists/remove-url", { country, url });
    load();
  };

  const toggleActive = async () => {
    setBusy(true);
    try {
      await post("/api/watchlists/set-active", { country, active: !active });
      await load();
    } finally {
      setBusy(false);
    }
  };

  const [runNowBusy, setRunNowBusy] = useState(false);
  const runNow = async () => {
    setRunNowBusy(true);
    try {
      await post("/api/scrape-runs/run-now", { country });
      // The job takes a moment to insert its scrape_runs row; poll shortly after.
      setTimeout(load, 1500);
    } finally {
      setRunNowBusy(false);
    }
  };

  return (
    <div className="content-wrap scheduled">
      <section className="hero">
        <div>
          <h1>{text(language, `Scheduled · ${country}`, `المجدولة · ${country}`)}</h1>
          <p>
            {text(
              language,
              `The scraper re-checks these ${country} links twice a day and files new tenders under Review. Switch country in the top bar to manage another.`,
              `يعيد المستخرج فحص روابط ${country} هذه مرتين يومياً ويضيف العطاءات الجديدة إلى المراجعة. غيّر الدولة من الشريط العلوي لإدارة دولة أخرى.`,
            )}
          </p>
        </div>
        {links.length > 0 && (
          <div className="sched-hero-actions">
            <button
              className="ghost-button"
              disabled={runNowBusy || !!running}
              onClick={runNow}
              title={text(language, "Run the scraper now instead of waiting for the schedule", "شغّل الفحص الآن بدلاً من انتظار الجدولة")}
            >
              <Zap size={14} />
              {running
                ? text(language, "Running…", "قيد التشغيل…")
                : text(language, "Run now", "شغّل الآن")}
            </button>
            <button className="primary-button" disabled={busy} onClick={toggleActive}>
              {active ? <Pause size={15} /> : <Play size={15} />}
              {active
                ? text(language, "Scraping on", "الفحص مُفعّل")
                : text(language, "Scraping off", "الفحص متوقف")}
            </button>
          </div>
        )}
      </section>

      {error && (
        <div className="api-error">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {/* ── status ─────────────────────────────────────────── */}
      {loading ? (
        <section className="table-panel">
          <div className="empty-state">{text(language, "Loading…", "جارٍ التحميل…")}</div>
        </section>
      ) : running ? (
        <section className="sched-status sched-running">
          <Loader size={30} className="spin" />
          <div>
            <h2>{text(language, "A scheduled scrape is running", "تُنفَّذ عملية استخراج مجدولة الآن")}</h2>
            <p>{text(language, "started", "بدأت")} {fmt(running.startedAt)}</p>
            <p className="sched-progress">
              {text(
                language,
                `${running.linksDone} / ${running.linksTotal} links accessed`,
                `${running.linksDone} / ${running.linksTotal} رابط تم الوصول إليه`,
              )}
              {running.newCount > 0 &&
                " · " + text(language, `${running.newCount} new so far`, `${running.newCount} جديد حتى الآن`)}
            </p>
          </div>
        </section>
      ) : lastDone ? (
        <section className="sched-status sched-done">
          <CheckCircle2 size={30} />
          <div>
            <h2>{text(language, "Last run finished", "انتهت آخر عملية")}</h2>
            <p>{lastDone.finishedAt ? fmt(lastDone.finishedAt) : ""}</p>
            <div className="sched-metrics">
              <span><b>{lastDone.linksTotal}</b> {text(language, "links accessed", "رابط تم الوصول إليه")}</span>
              <span><b>{lastDone.newCount}</b> {text(language, "new tenders", "عطاء جديد")}</span>
              <span><b>{lastDone.updatedCount}</b> {text(language, "updated", "محدّث")}</span>
              <span><b>{lastDone.skippedCount}</b> {text(language, "unchanged", "دون تغيير")}</span>
              <span className={lastDone.failedCount ? "sched-fail" : ""}>
                <b>{lastDone.failedCount}</b> {text(language, "failed", "فشل")}
              </span>
            </div>
          </div>
        </section>
      ) : (
        <section className="sched-status">
          <CalendarDays size={30} />
          <div>
            <h2>{text(language, "No runs yet", "لا توجد عمليات بعد")}</h2>
            <p>
              {links.length
                ? text(
                    language,
                    `Add the Windows schedule with setup-schedule.ps1, or run once now: node scrape-job.mjs --country ${country}`,
                    `أضف جدولة ويندوز عبر setup-schedule.ps1، أو شغّلها الآن: node scrape-job.mjs --country ${country}`,
                  )
                : text(language, "Add some links below first.", "أضف بعض الروابط أدناه أولاً.")}
            </p>
          </div>
        </section>
      )}

      {/* ── links ──────────────────────────────────────────── */}
      <section className="table-panel">
        <div className="wl-head">
          <h2>{text(language, `Links checked (${links.length})`, `الروابط المفحوصة (${links.length})`)}</h2>
          <button className="ghost-button" onClick={() => setShowAdd((v) => !v)}>
            <Plus size={14} /> {text(language, "Add links", "إضافة روابط")}
          </button>
        </div>

        {showAdd && (
          <div className="sched-add">
            <textarea
              rows={5}
              dir="ltr"
              placeholder={text(
                language,
                "Paste portal URLs (one per line), or drop an exported bookmarks .html below",
                "الصق روابط البوابات (سطر لكل رابط)، أو أفلت ملف مفضلات أدناه",
              )}
              value={urlText}
              onChange={(e) => reparse(e.target.value)}
            />
            <div className="sched-add-row">
              <input
                type="file"
                accept=".html,.htm,text/html"
                onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])}
              />
              {parsed && (
                <span className="wl-parsed">
                  {text(language, `${parsed.urls.length} ready`, `${parsed.urls.length} جاهز`)}
                  {parsed.social > 0 &&
                    " · " + text(language, `${parsed.social} social skipped`, `تجاهل ${parsed.social} تواصل`)}
                </span>
              )}
              <button
                className="primary-button"
                disabled={busy || !parsed?.urls.length}
                onClick={addLinks}
              >
                {busy
                  ? text(language, "Adding…", "جارٍ الإضافة…")
                  : text(language, `Add ${parsed?.urls.length ?? 0} to ${country}`, `أضف ${parsed?.urls.length ?? 0} إلى ${country}`)}
              </button>
            </div>
            {addMsg && <p className="wl-parsed">{addMsg}</p>}
          </div>
        )}

        {!links.length ? (
          <div className="empty-state">{text(language, "No links yet.", "لا توجد روابط بعد.")}</div>
        ) : (
          <ul className="sched-links">
            {links.map((u) => (
              <li key={u}>
                <a href={u} target="_blank" rel="noreferrer" dir="ltr">{u}</a>
                <button className="wl-del" title={text(language, "Remove", "إزالة")} onClick={() => removeLink(u)}>
                  <X size={13} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {lastDone && lastDone.errors?.length > 0 && (
        <section className="table-panel">
          <div className="wl-head">
            <h2>{text(language, "Links that failed last run", "روابط فشلت في آخر تشغيل")}</h2>
          </div>
          <ul className="wl-runs">
            {lastDone.errors.slice(0, 30).map((e, idx) => (
              <li key={idx}>
                <strong dir="ltr">{e.url}</strong>
                <span>{e.error}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="table-panel">
        <div className="wl-head">
          <h2>{text(language, "Run history", "سجل التشغيل")}</h2>
        </div>
        {!runs.length ? (
          <div className="empty-state">{text(language, "Nothing yet.", "لا شيء بعد.")}</div>
        ) : (
          <table className="wl-table">
            <thead>
              <tr>
                <th>{text(language, "Started", "البداية")}</th>
                <th>{text(language, "Links", "روابط")}</th>
                <th>{text(language, "New", "جديد")}</th>
                <th>{text(language, "Updated", "محدّث")}</th>
                <th>{text(language, "Unchanged", "دون تغيير")}</th>
                <th>{text(language, "Failed", "فشل")}</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id}>
                  <td>{fmt(r.startedAt)}</td>
                  <td>{r.running ? `${r.linksDone}/${r.linksTotal}` : r.linksTotal}</td>
                  <td>{r.newCount}</td>
                  <td>{r.updatedCount}</td>
                  <td>{r.skippedCount}</td>
                  <td className={r.failedCount ? "sched-fail" : ""}>{r.failedCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
