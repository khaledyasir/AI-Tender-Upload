import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Gauge, Globe2, Loader, Minus, Plus, RotateCcw, Share2, Sparkles, Timer } from "lucide-react";
import { friendlyError, problemText, text } from "./lib";

type Lang = "en" | "ar";
type Limits = { maxParallelLinks: number; maxPerHost: number; maxSocialLinks: number; claudeConcurrency: number; linkBudgetSeconds: number };

const FIELDS: { key: keyof Limits; min: number; max: number; step?: number; icon: typeof Gauge; en: string; ar: string; helpEn: string; helpAr: string }[] = [
  {
    key: "maxParallelLinks", min: 1, max: 12, icon: Gauge,
    en: "Links read at the same time", ar: "الروابط التي تُقرأ في الوقت نفسه",
    helpEn: "The most links the server reads together, across everyone. Higher is faster but uses more memory. Start at 4. If links start failing with \"took too long\", lower it.",
    helpAr: "أكبر عدد من الروابط يقرؤها الخادم معاً لكل المستخدمين. الرقم الأعلى أسرع لكنه يستهلك ذاكرة أكثر. ابدأ بـ 4. إذا بدأت الروابط تفشل بسبب البطء فخفّضه.",
  },
  {
    key: "maxPerHost", min: 1, max: 6, icon: Globe2,
    en: "Links from the same website at once", ar: "الروابط من الموقع نفسه معاً",
    helpEn: "Keeps the load on a single website low so it does not block you. 2 is a safe number.",
    helpAr: "يُبقي الضغط على الموقع الواحد منخفضاً حتى لا يحظرك. الرقم 2 آمن.",
  },
  {
    key: "maxSocialLinks", min: 1, max: 6, icon: Share2,
    en: "Facebook / Instagram links at once", ar: "روابط فيسبوك / إنستغرام معاً",
    helpEn: "They share one signed-in account, so keep it low. Page loads are always spaced out, so 3 is normal. If the account ever gets a security check from Facebook, lower it to 1.",
    helpAr: "تشترك في حساب واحد مسجَّل الدخول، لذا أبقِ الرقم منخفضاً. تُباعَد عمليات تحميل الصفحات دائماً، فالرقم 3 طبيعي. إذا طلب فيسبوك فحصاً أمنياً للحساب فخفّضه إلى 1.",
  },
  {
    key: "linkBudgetSeconds", min: 30, max: 600, step: 10, icon: Timer,
    en: "Longest a single link may take (seconds)", ar: "أطول وقت مسموح للرابط الواحد (بالثواني)",
    helpEn: "A link that is not finished by then is stopped and tried again on its own at the end. Keep it BELOW the web server's own limit (IIS stops requests after about 120 seconds), or links fail with \"something went wrong\".",
    helpAr: "الرابط الذي لا ينتهي خلال هذه المدة يُوقف ثم يُعاد فحصه منفرداً في النهاية. اجعله أقل من حدّ خادم الويب نفسه (IIS يقطع الطلبات بعد نحو 120 ثانية) وإلا ستفشل الروابط برسالة «حدث خطأ».",
  },
  {
    key: "claudeConcurrency", min: 1, max: 20, icon: Sparkles,
    en: "AI requests at the same time", ar: "طلبات الذكاء الاصطناعي في الوقت نفسه",
    helpEn: "How many AI requests are sent together. If you see \"too many requests\" errors, lower it.",
    helpAr: "عدد طلبات الذكاء الاصطناعي المرسلة معاً. إذا ظهرت رسائل \"طلبات كثيرة\" فخفّضه.",
  },
];

/** Admin-only: the limits that keep many links running at once safe. Changes apply straight away, no restart. */
export function Settings({ language, onSaved }: { language: Lang; onSaved?: (v: Limits) => void }) {
  const [saved, setSaved] = useState<Limits | null>(null);
  const [draft, setDraft] = useState<Limits | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const tr = (en: string, ar: string) => text(language, en, ar);

  useEffect(() => {
    fetch("/api/settings")
      .then(async (r) => { if (!r.ok) throw new Error(problemText(r.status, undefined, language)); return r.json() as Promise<Limits>; })
      .then((v) => { setSaved(v); setDraft(v); })
      .catch((e) => setError(friendlyError(e, language)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = async (body: object) => {
    setBusy(true); setError(""); setDone(false);
    try {
      const res = await fetch("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = (await res.json().catch(() => ({}))) as Limits & { error?: string };
      if (!res.ok) throw new Error(problemText(res.status, d.error, language));
      setSaved(d); setDraft(d); setDone(true); onSaved?.(d);
      setTimeout(() => setDone(false), 2500);
    } catch (e) {
      setError(friendlyError(e, language));
    } finally {
      setBusy(false);
    }
  };

  const changed = !!saved && !!draft && FIELDS.some((f) => saved[f.key] !== draft[f.key]);

  return (
    <div className="content-wrap settings-page">
      <div className="hero"><div><h1>{tr("Settings", "الإعدادات")}</h1><p>{tr("How many links can be checked together. Changes apply immediately, no restart needed.", "كم رابطاً يمكن فحصه معاً. تُطبَّق التغييرات فوراً دون إعادة تشغيل.")}</p></div></div>

      {error && <div className="api-error"><AlertCircle size={16} /><span>{error}</span></div>}
      {!draft ? (
        !error && <div className="empty-state"><Loader size={16} className="spin" /> {tr("Loading…", "جارٍ التحميل…")}</div>
      ) : (
        <section className="table-panel st-panel">
          {FIELDS.map((f) => {
            const Icon = f.icon;
            const v = draft[f.key];
            return (
              <div key={f.key} className="st-row">
                <span className="st-ico"><Icon size={18} /></span>
                <div className="st-text">
                  <strong>{text(language, f.en, f.ar)}</strong>
                  <small>{text(language, f.helpEn, f.helpAr)}</small>
                </div>
                <div className="st-step" role="group" aria-label={text(language, f.en, f.ar)}>
                  <button type="button" disabled={v <= f.min || busy} onClick={() => setDraft({ ...draft, [f.key]: Math.max(f.min, v - (f.step ?? 1)) })} aria-label={tr("Less", "أقل")}><Minus size={16} /></button>
                  <output>{v}</output>
                  <button type="button" disabled={v >= f.max || busy} onClick={() => setDraft({ ...draft, [f.key]: Math.min(f.max, v + (f.step ?? 1)) })} aria-label={tr("More", "أكثر")}><Plus size={16} /></button>
                </div>
              </div>
            );
          })}
          <div className="st-actions">
            <button type="button" className="primary-button" disabled={!changed || busy} onClick={() => send(draft)}>
              {busy ? <Loader size={15} className="spin" /> : <CheckCircle2 size={15} />} {tr("Save", "حفظ")}
            </button>
            <button type="button" className="ghost-button" disabled={busy} onClick={() => send({ reset: true })}>
              <RotateCcw size={14} /> {tr("Restore the standard numbers", "استعادة الأرقام القياسية")}
            </button>
            {done && <span className="st-done"><CheckCircle2 size={15} /> {tr("Saved. It is already in use.", "تم الحفظ وهو مُطبَّق الآن.")}</span>}
          </div>
        </section>
      )}
    </div>
  );
}
