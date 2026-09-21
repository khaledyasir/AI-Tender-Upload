import { ChangeEvent, useEffect, useRef, useState } from "react";
import { Camera, LogOut, ShieldCheck, Trash2, AlertTriangle } from "lucide-react";
import { Country, text } from "./lib";
import { readAvatarFile } from "./auth";
import { clearDrafts } from "./drafts";

export function Profile({
  language,
  username,
  avatarUrl,
  country,
  onAvatarChange,
  onSignOut,
}: {
  language: "en" | "ar";
  username: string;
  avatarUrl: string;
  country: Country;
  onAvatarChange: (dataUrl: string) => void;
  onSignOut: () => void;
}) {
  const initial = (username || "?").trim().charAt(0).toUpperCase();
  const fileRef = useRef<HTMLInputElement>(null);
  const [cacheMsg, setCacheMsg] = useState("");
  const [resetEnabled, setResetEnabled] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [resetResult, setResetResult] = useState("");
  const [resetError, setResetError] = useState("");

  useEffect(() => {
    fetch("/api/admin/reset-database")
      .then((r) => r.json())
      .then((d: { enabled?: boolean }) => setResetEnabled(!!d.enabled))
      .catch(() => setResetEnabled(false));
  }, []);

  const resetDatabase = async () => {
    setResetBusy(true);
    setResetError("");
    setResetResult("");
    try {
      const res = await fetch("/api/admin/reset-database", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: resetConfirmText }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        cleared?: Record<string, number>;
        backupFile?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const totalCleared = Object.values(data.cleared || {}).reduce((a, b) => a + b, 0);
      setResetResult(
        text(
          language,
          `Cleared ${totalCleared} row(s) (tenders: ${data.cleared?.tenders ?? 0}, watchlists: ${data.cleared?.watchlists ?? 0}). Backup saved as backups/${data.backupFile}.`,
          `تم مسح ${totalCleared} صف (عطاءات: ${data.cleared?.tenders ?? 0}، قوائم مراقبة: ${data.cleared?.watchlists ?? 0}). حُفظت نسخة احتياطية باسم backups/${data.backupFile}.`,
        ),
      );
      setResetConfirmText("");
    } catch (err) {
      setResetError(err instanceof Error ? err.message : "Failed to reset database");
    } finally {
      setResetBusy(false);
    }
  };

  const clearCache = () => {
    const n = clearDrafts();
    setCacheMsg(
      text(
        language,
        n ? `Cleared ${n} unsaved draft${n === 1 ? "" : "s"}.` : "No unsaved drafts were cached.",
        n ? `تم مسح ${n} مسودة غير محفوظة.` : "لا توجد مسودات غير محفوظة.",
      ),
    );
  };

  const pickPhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-picking the same file later
    if (!file) return;
    try {
      onAvatarChange(await readAvatarFile(file));
    } catch {
      /* unreadable file — keep the current picture */
    }
  };

  return (
    <div className="content-wrap profile">
      <section className="hero">
        <div>
          <h1>{text(language, "Profile", "الملف الشخصي")}</h1>
          <p>
            {text(
              language,
              "Your account details for the TenderJo Intelligence console.",
              "بيانات حسابك في لوحة TenderJo Intelligence.",
            )}
          </p>
        </div>
      </section>

      <section className="profile-card">
        <div className="profile-avatar-wrap">
          {avatarUrl ? (
            <img className="profile-avatar profile-avatar-xl" src={avatarUrl} alt="" />
          ) : (
            <span className="profile-avatar profile-avatar-xl">{initial}</span>
          )}
          <button
            type="button"
            className="profile-avatar-edit"
            title={text(language, "Change photo", "تغيير الصورة")}
            onClick={() => fileRef.current?.click()}
          >
            <Camera size={13} />
          </button>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickPhoto} />
        </div>
        <div>
          <h2>{username || text(language, "Admin", "المدير")}</h2>
          <span className="profile-role">
            <ShieldCheck size={13} /> {text(language, "Administrator", "مسؤول النظام")}
          </span>
          <p className="profile-note">
            {text(
              language,
              "This is a temporary local admin account. It will be replaced by TenderJo company employee accounts (with their own profile photos) once single sign-on is connected — until then, the photo above is stored only on this device.",
              "هذا حساب مسؤول محلي مؤقت، وسيُستبدل بحسابات موظفي شركة TenderJo (بصورها الشخصية) عند ربط تسجيل الدخول الموحّد — وحتى ذلك الحين، تُحفظ الصورة أعلاه على هذا الجهاز فقط.",
            )}
          </p>
        </div>
      </section>

      <section className="table-panel">
        <div className="wl-head">
          <h2>{text(language, "Account details", "تفاصيل الحساب")}</h2>
        </div>
        <ul className="profile-details">
          <li>
            <span>{text(language, "Username", "اسم المستخدم")}</span>
            <strong dir="ltr">{username || "—"}</strong>
          </li>
          <li>
            <span>{text(language, "Role", "الدور")}</span>
            <strong>{text(language, "Administrator", "مسؤول")}</strong>
          </li>
          <li>
            <span>{text(language, "Active region", "المنطقة النشطة")}</span>
            <strong>
              {country.flag} {language === "ar" ? country.arabicName : country.name}
            </strong>
          </li>
          <li>
            <span>{text(language, "Interface language", "لغة الواجهة")}</span>
            <strong>{language === "en" ? "English" : "العربية"}</strong>
          </li>
        </ul>
      </section>

      <section className="table-panel">
        <div className="wl-head">
          <h2>{text(language, "Local cache", "التخزين المؤقت المحلي")}</h2>
        </div>
        <div className="profile-cache-row">
          <p className="profile-note" style={{ margin: 0 }}>
            {text(
              language,
              "Clears unsaved draft edits stored on this device. Published tenders and your photo are not affected.",
              "يمسح مسودات التعديل غير المحفوظة على هذا الجهاز، دون التأثير على العطاءات المنشورة أو صورتك.",
            )}
          </p>
          <button type="button" className="ghost-button" onClick={clearCache}>
            <Trash2 size={14} /> {text(language, "Clear local cache", "مسح التخزين المؤقت")}
          </button>
        </div>
        {cacheMsg && <p className="wl-parsed">{cacheMsg}</p>}
      </section>

      {resetEnabled && (
        <section className="table-panel danger-zone">
          <div className="wl-head">
            <h2>
              <AlertTriangle size={15} /> {text(language, "Danger zone — testing only", "منطقة خطر — للاختبار فقط")}
            </h2>
          </div>
          <p className="profile-note" style={{ margin: "0 0 12px" }}>
            {text(
              language,
              "Wipes tenders, watchlists, scrape history and the usage log. Sources, categories and entities are kept. A backup of tenders + watchlists is saved to the server's backups/ folder first. This is only reachable because ALLOW_DB_RESET=1 is set in .env — remove it before a real launch.",
              "يمسح العطاءات وقوائم المراقبة وسجل الفحص وسجل الاستخدام، مع الإبقاء على المصادر والفئات والجهات. تُحفظ نسخة احتياطية من العطاءات وقوائم المراقبة في مجلد backups/ على الخادم أولاً. هذا الخيار متاح فقط لأن ALLOW_DB_RESET=1 مفعّل في .env — أزله قبل الإطلاق الفعلي.",
            )}
          </p>
          <div className="danger-zone-confirm">
            <input
              type="text"
              dir="ltr"
              value={resetConfirmText}
              onChange={(e) => setResetConfirmText(e.target.value)}
              placeholder={text(language, 'Type CLEAR to confirm', 'اكتب CLEAR للتأكيد')}
            />
            <button
              type="button"
              className="danger-button"
              disabled={resetConfirmText !== "CLEAR" || resetBusy}
              onClick={resetDatabase}
            >
              <Trash2 size={14} /> {resetBusy ? text(language, "Clearing…", "جارٍ المسح…") : text(language, "Clear database", "مسح قاعدة البيانات")}
            </button>
          </div>
          {resetResult && <p className="wl-parsed">{resetResult}</p>}
          {resetError && (
            <div className="api-error">
              <AlertTriangle size={16} />
              <span>{resetError}</span>
            </div>
          )}
        </section>
      )}

      <button className="danger-button" onClick={onSignOut}>
        <LogOut size={15} /> {text(language, "Sign out", "تسجيل الخروج")}
      </button>
    </div>
  );
}
