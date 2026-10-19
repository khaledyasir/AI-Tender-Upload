import { useEffect, useState } from "react";
import { AlertCircle, DollarSign, Loader, Zap } from "lucide-react";
import { text, problemText } from "./lib";

type Lang = "en" | "ar";

interface UsageDay {
  date: string; // YYYY-MM-DD
  cost: number;
  calls: number;
}
interface UsageKind {
  kind: string;
  cost: number;
  inputTokens: number;
  outputTokens: number;
  calls: number;
}
interface UsageResponse {
  today: { cost: number; inputTokens: number; outputTokens: number; calls: number };
  series: UsageDay[];
  byKind: UsageKind[];
  allTime: { cost: number; calls: number };
}

const KIND_LABEL: Record<string, { en: string; ar: string }> = {
  image_extract: { en: "Image / document upload", ar: "رفع صورة أو مستند" },
  url_extract: { en: "URL extraction (incl. scheduled)", ar: "استخراج من رابط (بما فيه المجدول)" },
  translate: { en: "Translate button", ar: "زر الترجمة" },
  pdf_enrich: { en: "Scheduled PDF enrichment", ar: "إثراء PDF المجدول" },
  bulk_dev: { en: "Dev bulk-process script", ar: "سكربت المعالجة الجماعية" },
};

const fmtUsd = (n: number) => (n < 0.01 && n > 0 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);

// Fill in any day the API has no rows for (nothing spent that day) so the
// chart shows a real continuous 30-day timeline instead of skipping gaps.
function fillDays(series: UsageDay[], days: number): UsageDay[] {
  const byDate = new Map(series.map((d) => [d.date, d]));
  const out: UsageDay[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    out.push(byDate.get(key) || { date: key, cost: 0, calls: 0 });
  }
  return out;
}

export function Usage({ language }: { language: Lang }) {
  const [data, setData] = useState<UsageResponse | null>(null);
  const [error, setError] = useState("");
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    fetch("/api/usage?days=30")
      .then((r) => {
        if (r.status === 403) throw new Error("forbidden");
        if (!r.ok) throw new Error(problemText(r.status, undefined, language));
        return r.json();
      })
      .then(setData)
      .catch((e) => setError(e.message === "forbidden" ? "forbidden" : text(language, "Could not load usage.", "تعذّر تحميل بيانات الاستخدام.")));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (error === "forbidden") {
    return (
      <div className="content-wrap usage">
        <div className="api-error"><AlertCircle size={16} /><span>{text(language, "Admins only.", "للمسؤولين فقط.")}</span></div>
      </div>
    );
  }
  if (error) {
    return (
      <div className="content-wrap usage">
        <div className="api-error"><AlertCircle size={16} /><span>{error}</span></div>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="content-wrap usage">
        <div className="empty-state"><Loader size={16} className="spin" /> {text(language, "Loading…", "جارٍ التحميل…")}</div>
      </div>
    );
  }

  const days = fillDays(data.series, 30);
  const maxCost = Math.max(0.01, ...days.map((d) => d.cost));
  const W = 760, H = 160, barGap = 2;
  const barW = W / days.length - barGap;

  return (
    <div className="content-wrap usage">
      <section className="hero">
        <div>
          <h1>{text(language, "API Usage", "استخدام واجهة الذكاء الاصطناعي")}</h1>
          <p>
            {text(
              language,
              "What this portal has spent calling Claude, tracked locally from every extraction, translation, and scheduled scrape. Not an official Anthropic billing statement.",
              "ما أنفقته هذه البوابة على استدعاءات Claude, يُحتسب محلياً من كل عملية استخراج وترجمة وفحص مجدول. ليس كشف فوترة رسمي من Anthropic.",
            )}
          </p>
        </div>
      </section>

      <div className="usage-stats">
        <div className="usage-stat">
          <span className="usage-stat-label"><DollarSign size={12} /> {text(language, "Today", "اليوم")}</span>
          <strong>{fmtUsd(data.today.cost)}</strong>
          <span className="usage-stat-sub">{text(language, `${data.today.calls} call(s)`, `${data.today.calls} استدعاء`)}</span>
        </div>
        <div className="usage-stat">
          <span className="usage-stat-label"><Zap size={12} /> {text(language, "Last 30 days", "آخر 30 يوماً")}</span>
          <strong>{fmtUsd(days.reduce((s, d) => s + d.cost, 0))}</strong>
          <span className="usage-stat-sub">{text(language, `${days.reduce((s, d) => s + d.calls, 0)} call(s)`, `${days.reduce((s, d) => s + d.calls, 0)} استدعاء`)}</span>
        </div>
        <div className="usage-stat">
          <span className="usage-stat-label">{text(language, "All time", "الإجمالي الكلي")}</span>
          <strong>{fmtUsd(data.allTime.cost)}</strong>
          <span className="usage-stat-sub">{text(language, `${data.allTime.calls} call(s)`, `${data.allTime.calls} استدعاء`)}</span>
        </div>
      </div>

      <section className="table-panel">
        <div className="wl-head">
          <h2>{text(language, "Daily spend, last 30 days", "الإنفاق اليومي، آخر 30 يوماً")}</h2>
        </div>
        <div className="usage-chart-wrap">
          <svg
            className="usage-chart"
            viewBox={`0 0 ${W} ${H + 20}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={text(language, "Bar chart of daily API cost for the last 30 days", "مخطط شريطي لتكلفة الاستخدام اليومية لآخر 30 يوماً")}
          >
            <line x1={0} y1={H} x2={W} y2={H} className="usage-chart-baseline" />
            {days.map((d, i) => {
              const h = maxCost > 0 ? (d.cost / maxCost) * (H - 8) : 0;
              const x = i * (barW + barGap);
              return (
                <rect
                  key={d.date}
                  x={x}
                  y={H - h}
                  width={Math.max(1, barW)}
                  height={Math.max(h, d.cost > 0 ? 2 : 0)}
                  rx={2}
                  className={`usage-bar${hover === i ? " usage-bar--hover" : ""}`}
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover((v) => (v === i ? null : v))}
                />
              );
            })}
          </svg>
          {hover != null && (
            <div
              className="usage-tooltip"
              style={{ left: `${((hover + 0.5) / days.length) * 100}%` }}
            >
              <strong>{days[hover].date}</strong>
              <span>{fmtUsd(days[hover].cost)}</span>
              <span>{text(language, `${days[hover].calls} call(s)`, `${days[hover].calls} استدعاء`)}</span>
            </div>
          )}
        </div>
      </section>

      <section className="table-panel">
        <div className="wl-head">
          <h2>{text(language, "Breakdown by feature (last 30 days)", "التوزيع حسب الميزة (آخر 30 يوماً)")}</h2>
        </div>
        {!data.byKind.length ? (
          <div className="empty-state">{text(language, "No API calls yet.", "لا توجد استدعاءات بعد.")}</div>
        ) : (
          <table className="wl-table">
            <thead>
              <tr>
                <th>{text(language, "Feature", "الميزة")}</th>
                <th>{text(language, "Cost", "التكلفة")}</th>
                <th>{text(language, "Calls", "الاستدعاءات")}</th>
                <th>{text(language, "Tokens (in / out)", "الرموز (دخول / خروج)")}</th>
              </tr>
            </thead>
            <tbody>
              {data.byKind.map((k) => (
                <tr key={k.kind}>
                  <td>{text(language, KIND_LABEL[k.kind]?.en || k.kind, KIND_LABEL[k.kind]?.ar || k.kind)}</td>
                  <td>{fmtUsd(k.cost)}</td>
                  <td>{k.calls}</td>
                  <td dir="ltr">{k.inputTokens.toLocaleString()} / {k.outputTokens.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
