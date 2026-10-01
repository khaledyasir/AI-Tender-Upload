import { ChangeEvent, useRef, useState } from "react";
import { Camera, LogOut, ShieldCheck, Trash2 } from "lucide-react";
import { Country, text } from "./lib";
import { readAvatarFile, getRole, hasRole } from "./auth";
import { SourcesAdmin } from "./SourcesAdmin";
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
  const initial = (username || "?").trim().charAt(0).toUpperCase();
  const fileRef = useRef<HTMLInputElement>(null);
  const [cacheMsg, setCacheMsg] = useState("");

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

      {/* Admin only here for UX; the server enforces it on /api/sources/import. */}
      {hasRole(getRole(), "admin") && <SourcesAdmin language={language} onChanged={onSourcesChanged} />}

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
