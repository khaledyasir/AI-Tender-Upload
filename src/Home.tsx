import { ArrowRight, CheckCircle2, ClipboardCheck, Globe2, UploadCloud } from "lucide-react";
import { text } from "./lib";

/* Landing page shown right after sign-in: the work is a pipeline (bring tenders in → review → approved),
   so the page is laid out as that pipeline. Only the Review tile is loud; everything else stays quiet. */

export type HomeStats = {
  review: number;
  approved: number;
  ready: number; // review tenders with every required field filled
  missing: number; // review tenders still missing fields
  addedToday: number;
  linksWaiting: number; // pending links in the saved bookmark list
  linksFailed: number;
};

type Mode = "images" | "url" | "review" | "approved";

export function Home({ language, username, countryName, flag, stats, onGo }: {
  language: "en" | "ar";
  username: string;
  countryName: string;
  flag: string;
  stats: HomeStats;
  onGo: (mode: Mode) => void;
}) {
  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? text(language, "Good morning", "صباح الخير") : hour < 18 ? text(language, "Good afternoon", "مساء الخير") : text(language, "Good evening", "مساء الخير");
  const n = (v: number) => v.toLocaleString(language === "ar" ? "ar" : "en");
  const readyPct = stats.review ? Math.round((stats.ready / stats.review) * 100) : 0;

  return (
    <div className="home">
      <header className="home-head">
        <div>
          <h1>{greeting}{username ? <>{language === "ar" ? "،" : ","} <span className="home-name">{username.split("@")[0]}</span></> : ""}</h1>
          <p>{text(language, "Where do you want to start?", "من أين تريد أن تبدأ؟")}</p>
        </div>
        <div className="home-meta">
          <span className="home-country"><span aria-hidden="true">{flag}</span> {countryName}</span>
          <span className="home-today"><strong>{n(stats.addedToday)}</strong> {text(language, "added today", "أُضيفت اليوم")}</span>
        </div>
      </header>

      <div className="home-flow">
        <section className="home-col home-col--in" aria-label={text(language, "Add tenders", "إضافة عطاءات")}>
          <h2>{text(language, "Add tenders", "إضافة عطاءات")}</h2>
          <button type="button" className="home-tile home-tile--images" onClick={() => onGo("images")}>
            <span className="home-ico"><UploadCloud size={26} /></span>
            <span className="home-tile-body">
              <strong>{text(language, "Images and files", "الصور والملفات")}</strong>
              <small>{text(language, "Upload a picture, PDF or Word file and read the tenders in it.", "ارفع صورة أو ملف PDF أو Word واقرأ العطاءات الموجودة فيه.")}</small>
            </span>
            <ArrowRight size={18} className="home-go" />
          </button>
          <button type="button" className="home-tile home-tile--links" onClick={() => onGo("url")}>
            <span className="home-ico"><Globe2 size={26} /></span>
            <span className="home-tile-body">
              <strong>{text(language, "Links", "الروابط")}</strong>
              <small>
                {stats.linksWaiting
                  ? text(language, `${n(stats.linksWaiting)} links waiting in your list${stats.linksFailed ? `, ${n(stats.linksFailed)} failed` : ""}.`, `${n(stats.linksWaiting)} رابط ينتظر في قائمتك${stats.linksFailed ? `، ${n(stats.linksFailed)} فاشل` : ""}.`)
                  : text(language, "Load a bookmarks file and check every link for new tenders.", "حمّل ملف إشارات مرجعية وافحص كل رابط بحثاً عن عطاءات جديدة.")}
              </small>
            </span>
            <ArrowRight size={18} className="home-go" />
          </button>
        </section>

        <span className="home-link" aria-hidden="true"><ArrowRight size={22} /></span>

        <section className="home-col home-col--review" aria-label={text(language, "Review", "المراجعة")}>
          <h2>{text(language, "Check and fix", "راجع وصحّح")}</h2>
          <button type="button" className="home-tile home-tile--review" onClick={() => onGo("review")}>
            <span className="home-ico"><ClipboardCheck size={26} /></span>
            <span className="home-review-count">
              <b>{n(stats.review)}</b>
              <em>{text(language, stats.review === 1 ? "tender to review" : "tenders to review", "عطاء بانتظار المراجعة")}</em>
            </span>
            <span className="home-bar" role="img" aria-label={text(language, `${readyPct}% ready to publish`, `${readyPct}% جاهز للنشر`)}>
              <i style={{ width: `${readyPct}%` }} />
            </span>
            <span className="home-review-split">
              <span><strong>{n(stats.ready)}</strong> {text(language, "ready to publish", "جاهز للنشر")}</span>
              <span><strong>{n(stats.missing)}</strong> {text(language, "missing fields", "حقول ناقصة")}</span>
            </span>
            <span className="home-cta">
              {stats.review ? text(language, "Start reviewing", "ابدأ المراجعة") : text(language, "Open review", "افتح المراجعة")} <ArrowRight size={16} />
            </span>
          </button>
        </section>

        <span className="home-link" aria-hidden="true"><ArrowRight size={22} /></span>

        <section className="home-col home-col--out" aria-label={text(language, "Approved", "المعتمد")}>
          <h2>{text(language, "Published", "المنشور")}</h2>
          <button type="button" className="home-tile home-tile--approved" onClick={() => onGo("approved")}>
            <span className="home-ico"><CheckCircle2 size={26} /></span>
            <span className="home-review-count">
              <b>{n(stats.approved)}</b>
              <em>{text(language, stats.approved === 1 ? "approved tender" : "approved tenders", "عطاء معتمد")}</em>
            </span>
            <span className="home-approved-note">{text(language, "Published and ready for TenderJo.", "منشورة وجاهزة لتندرجو.")}</span>
            <span className="home-cta home-cta--quiet">
              {text(language, "Open approved", "افتح المعتمد")} <ArrowRight size={16} />
            </span>
          </button>
        </section>
      </div>
    </div>
  );
}
