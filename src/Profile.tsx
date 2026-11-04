import { ChangeEvent, FormEvent, useRef, useState } from "react";
import { AlertCircle, Camera, CheckCircle2, KeyRound, LogOut, ShieldCheck, Trash2 } from "lucide-react";
import { Country, text, initials, problemText, friendlyError } from "./lib";
import { readAvatarFile, getRole, hasRole } from "./auth";
import { SourcesAdmin } from "./SourcesAdmin";
import { SocialAccounts } from "./SocialAccounts";
import { LogsAdmin } from "./LogsAdmin";
import { FlagsAdmin } from "./FlagsAdmin";
import { ServerUpdate } from "./ServerUpdate";
import { clearDrafts } from "./drafts";

export function Profile({
  language,
  username,
  avatarUrl,
  country,
  onAvatarChange,
  onSignOut,
  onSourcesChanged,
}: {
  language: "en" | "ar";
  username: string;
  avatarUrl: string;
  country: Country;
  onAvatarChange: (dataUrl: string) => void;
  onSignOut: () => void;
  onSourcesChanged: () => void;
}) {
  const initial = initials(username);
  const fileRef = useRef<HTMLInputElement>(null);
  const [cacheMsg, setCacheMsg] = useState("");

  // Change my own password (needs the current one; other devices get signed out).
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState("");
  const [pwDone, setPwDone] = useState(false);
  const pwProblem =
    pw.next && pw.next.length < 8
      ? text(language, "At least 8 characters.", "٨ أحرف على الأقل.")
      : pw.confirm && pw.next !== pw.confirm
        ? text(language, "The two new passwords don't match.", "كلمتا المرور الجديدتان غير متطابقتين.")
        : "";
  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (pwProblem || !pw.current || !pw.next || pw.next !== pw.confirm) return;
    setPwBusy(true);
    setPwError("");
    setPwDone(false);
    try {
      const res = await fetch("/api/me/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: pw.current, newPassword: pw.next }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(problemText(res.status, data.error, language));
      setPw({ current: "", next: "", confirm: "" });
      setPwDone(true);
    } catch (err) {
      setPwError(friendlyError(err, language));
    } finally {
      setPwBusy(false);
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
      /* unreadable file, keep the current picture */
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
              "This is a temporary local admin account. It will be replaced by TenderJo company employee accounts (with their own profile photos) once single sign-on is connected, until then, the photo above is stored only on this device.",
              "هذا حساب مسؤول محلي مؤقت، وسيُستبدل بحسابات موظفي شركة TenderJo (بصورها الشخصية) عند ربط تسجيل الدخول الموحّد، وحتى ذلك الحين، تُحفظ الصورة أعلاه على هذا الجهاز فقط.",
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
            <strong dir="ltr">{username || "-"}</strong>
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
          <h2>{text(language, "Change password", "تغيير كلمة المرور")}</h2>
        </div>
        <form className="pw-form" onSubmit={changePassword}>
          <label>
            <span>{text(language, "Current password", "كلمة المرور الحالية")}</span>
            <input dir="ltr" type="password" autoComplete="current-password" value={pw.current}
              onChange={(e) => setPw({ ...pw, current: e.target.value })} required />
          </label>
          <label>
            <span>{text(language, "New password", "كلمة المرور الجديدة")}</span>
            <input dir="ltr" type="password" autoComplete="new-password" minLength={8} value={pw.next}
              onChange={(e) => setPw({ ...pw, next: e.target.value })} required />
          </label>
          <label>
            <span>{text(language, "Repeat new password", "أعد كتابة كلمة المرور الجديدة")}</span>
            <input dir="ltr" type="password" autoComplete="new-password" value={pw.confirm}
              onChange={(e) => setPw({ ...pw, confirm: e.target.value })} required />
          </label>
          <button className="primary-button" disabled={pwBusy || !pw.current || !pw.next || !!pwProblem || pw.next !== pw.confirm}>
            <KeyRound size={14} /> {pwBusy ? text(language, "Saving…", "جارٍ الحفظ…") : text(language, "Change password", "تغيير كلمة المرور")}
          </button>
        </form>
        {pwProblem && <p className="profile-note pw-hint">{pwProblem}</p>}
        {pwError && <div className="api-error"><AlertCircle size={16} /><span>{pwError}</span></div>}
        {pwDone && (
          <p className="wl-parsed pw-ok">
            <CheckCircle2 size={14} /> {text(language, "Password changed. Your other signed-in devices were signed out.", "تم تغيير كلمة المرور. تم تسجيل خروج أجهزتك الأخرى.")}
          </p>
        )}
      </section>

      {/* Admin only here for UX; the server enforces it on /api/sources/import. */}
      {hasRole(getRole(), "admin") && <SourcesAdmin language={language} onChanged={onSourcesChanged} />}
      {hasRole(getRole(), "admin") && <SocialAccounts language={language} />}
      {hasRole(getRole(), "admin") && <FlagsAdmin language={language} />}
      {hasRole(getRole(), "admin") && <ServerUpdate language={language} />}
      {hasRole(getRole(), "admin") && <LogsAdmin language={language} />}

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

      <button className="danger-button" onClick={onSignOut}>
        <LogOut size={15} /> {text(language, "Sign out", "تسجيل الخروج")}
      </button>
    </div>
  );
}
