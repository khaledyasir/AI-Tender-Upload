import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, KeyRound, Loader, LogIn, Trash2 } from "lucide-react";
import { askConfirm } from "./dialogs";
import { text, problemText, friendlyError } from "./lib";

/* Admin-only (Profile → Social accounts). One saved Facebook / Instagram account each, used when a
   link hits a real login wall. The password is write-only: the server never sends it back. */

type PlatformStatus = {
  name: string;
  configured: boolean;
  username: string;
  status: "none" | "unknown" | "connected" | "needs_verification" | "code_needed" | "bad_credentials" | "error";
  lastLoginAt: string;
  lastError: string;
};
type Status = { keyConfigured: boolean; platforms: Record<string, PlatformStatus> };

export function SocialAccounts({ language }: { language: "en" | "ar" }) {
  const [data, setData] = useState<Status | null>(null);
  const [form, setForm] = useState<Record<string, { username: string; password: string }>>({});
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [cookieText, setCookieText] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(() => {
    fetch("/api/social")
      .then((r) => r.json())
      .then((d: Status) => d?.platforms && setData(d))
      .catch(() => setError(text(language, "Could not load social accounts.", "تعذر تحميل الحسابات.")));
  }, [language]);
  useEffect(load, [load]);

  const call = async (key: string, url: string, init: RequestInit) => {
    setBusy(key);
    setError("");
    try {
      const res = await fetch(url, init);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(problemText(res.status, body.error, language));
      if (body.platforms) setData(body as Status);
      return body;
    } catch (err) {
      setError(friendlyError(err, language));
    } finally {
      setBusy("");
    }
  };
  const save = async (p: string) => {
    const f = form[p];
    if (!f?.username?.trim() || !f?.password) return;
    const ok = await call(`save-${p}`, `/api/social/${p}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) });
    if (ok) setForm((cur) => ({ ...cur, [p]: { username: "", password: "" } }));
  };

  const chip = (s: PlatformStatus["status"]) => {
    const map: Record<string, [string, string, string]> = {
      none: ["Not set", "غير مضبوط", "neutral"],
      unknown: ["Saved, not tested", "محفوظ، لم يُختبر", "neutral"],
      connected: ["Connected", "متصل", "ok"],
      needs_verification: ["Needs verification", "يحتاج تحققاً", "warn"],
      code_needed: ["Waiting for code", "بانتظار الرمز", "warn"],
      bad_credentials: ["Wrong password", "كلمة مرور خاطئة", "bad"],
      error: ["Login failed", "فشل الدخول", "bad"],
    };
    const [en, ar, tone] = map[s] ?? map.none;
    return <span className={`soc-chip soc-${tone}`}>{text(language, en, ar)}</span>;
  };

  return (
    <section className="table-panel src-admin">
      <div className="wl-head">
        <h2>{text(language, "Social accounts (admin)", "حسابات التواصل (للمسؤول)")}</h2>
      </div>
      <div className="src-admin-body">
        <p className="profile-note" style={{ margin: 0 }}>
          {text(
            language,
            "Facebook and Instagram links are read without logging in whenever possible. If a link genuinely needs a login, the saved account below is used. Use a dedicated account, not a personal one: automated access breaks the platforms' terms and the account can be restricted. If the platform asks for verification (2FA / checkpoint), complete it once in a normal browser, then press Test login.",
            "تُقرأ روابط فيسبوك وإنستغرام دون تسجيل دخول كلما أمكن. وإن احتاج الرابط فعلاً إلى تسجيل الدخول يُستخدم الحساب المحفوظ أدناه. استخدم حساباً مخصصاً وليس شخصياً: الوصول الآلي يخالف شروط المنصتين وقد يُقيَّد الحساب. إن طلبت المنصة تحققاً (مصادقة ثنائية / نقطة تفتيش) فأكمله مرة واحدة في متصفح عادي ثم اضغط اختبار الدخول.",
          )}
        </p>
        {data && !data.keyConfigured && (
          <div className="api-error">
            <AlertCircle size={16} />
            <span>{text(language, "Saving accounts is switched off: add SOCIAL_SESSION_KEY (64 hex characters) to the server's .env and restart. Links that hit a login wall will simply fail with a clear message until then.", "حفظ الحسابات معطّل: أضف SOCIAL_SESSION_KEY (٦٤ رمزاً سداسياً عشرياً) إلى ملف .env في الخادم وأعد التشغيل. حتى ذلك الحين تفشل الروابط التي تحتاج دخولاً برسالة واضحة.")}</span>
          </div>
        )}
        {error && <div className="api-error"><AlertCircle size={16} /><span>{error}</span></div>}

        {data && Object.entries(data.platforms).map(([p, st]) => (
          <div key={p} className="soc-row">
            <div className="soc-head">
              <strong>{st.name}</strong>
              {chip(st.status)}
              {st.username && <span className="soc-user" dir="ltr">{st.username}</span>}
              {st.lastLoginAt && <small>{text(language, "Last login", "آخر دخول")}: {new Date(st.lastLoginAt).toLocaleString()}</small>}
            </div>
            {st.lastError && st.status !== "connected" && <p className="soc-err"><AlertCircle size={13} /> {st.lastError}</p>}
            {st.configured && st.status !== "connected" && (
              <details className="soc-cookies">
                <summary>{text(language, "Easiest: use cookies from your normal browser (no login, no code)", "الأسهل: استخدم كوكيز متصفحك العادي (بدون دخول أو رمز)")}</summary>
                <ol className="profile-note">
                  <li>{text(language, `Log in to ${st.name} in your normal browser (Chrome/Edge).`, `سجّل الدخول إلى ${st.name} في متصفحك العادي.`)}</li>
                  <li>{text(language, "Install the “Cookie-Editor” extension, open it on the site, press Export → JSON.", "ثبّت إضافة Cookie-Editor وافتحها في الموقع ثم Export ← JSON.")}</li>
                  <li>{text(language, "Paste it here and press Use cookies.", "الصقه هنا ثم اضغط استخدام الكوكيز.")}</li>
                </ol>
                <textarea
                  dir="ltr"
                  rows={3}
                  placeholder='[{"name":"c_user", ...}]'
                  value={cookieText[p] ?? ""}
                  onChange={(e) => setCookieText({ ...cookieText, [p]: e.target.value })}
                />
                <button
                  type="button"
                  className="primary-button"
                  disabled={!!busy || !cookieText[p]?.trim()}
                  onClick={async () => {
                    const ok = await call(`ck-${p}`, `/api/social/${p}/cookies`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cookies: cookieText[p] }) });
                    if (ok) setCookieText({ ...cookieText, [p]: "" });
                  }}
                >
                  {busy === `ck-${p}` ? <Loader size={14} className="spin" /> : <KeyRound size={14} />} {text(language, "Use cookies", "استخدام الكوكيز")}
                </button>
              </details>
            )}
            {st.status === "code_needed" && (
              <div className="soc-form">
                <input
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder={text(language, "Code sent by " + st.name, "الرمز المرسل من " + st.name)}
                  value={codes[p] ?? ""}
                  onChange={(e) => setCodes({ ...codes, [p]: e.target.value })}
                />
                <button
                  type="button"
                  className="primary-button"
                  disabled={!!busy || !codes[p]?.trim()}
                  onClick={async () => {
                    const ok = await call(`code-${p}`, `/api/social/${p}/code`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: codes[p] }) });
                    if (ok) setCodes({ ...codes, [p]: "" });
                    else load();
                  }}
                >
                  {busy === `code-${p}` ? <Loader size={14} className="spin" /> : <CheckCircle2 size={14} />} {text(language, "Submit code", "إرسال الرمز")}
                </button>
              </div>
            )}
            <div className="soc-form">
              <input
                dir="ltr"
                autoComplete="off"
                placeholder={text(language, "Email / username", "البريد / اسم المستخدم")}
                value={form[p]?.username ?? ""}
                onChange={(e) => setForm({ ...form, [p]: { username: e.target.value, password: form[p]?.password ?? "" } })}
              />
              <input
                dir="ltr"
                type="password"
                autoComplete="new-password"
                placeholder={st.configured ? text(language, "New password (saved one is hidden)", "كلمة مرور جديدة (المحفوظة مخفية)") : text(language, "Password", "كلمة المرور")}
                value={form[p]?.password ?? ""}
                onChange={(e) => setForm({ ...form, [p]: { username: form[p]?.username ?? "", password: e.target.value } })}
              />
              <button type="button" className="primary-button" disabled={!data.keyConfigured || !!busy || !form[p]?.username?.trim() || !form[p]?.password} onClick={() => save(p)}>
                {busy === `save-${p}` ? <Loader size={14} className="spin" /> : <KeyRound size={14} />} {text(language, "Save", "حفظ")}
              </button>
              <button type="button" className="ghost-button" disabled={!st.configured || !!busy} onClick={() => call(`test-${p}`, `/api/social/${p}/test`, { method: "POST" })}>
                {busy === `test-${p}` ? <Loader size={14} className="spin" /> : st.status === "connected" ? <CheckCircle2 size={14} /> : <LogIn size={14} />} {text(language, "Test login", "اختبار الدخول")}
              </button>
              <button type="button" className="ghost-button" disabled={!st.configured || !!busy} onClick={async () => { if (await askConfirm(text(language, `Remove the saved ${st.name} account?`, `إزالة حساب ${st.name} المحفوظ؟`), true)) call(`del-${p}`, `/api/social/${p}`, { method: "DELETE" }); }}>
                <Trash2 size={14} /> {text(language, "Disconnect", "فصل")}
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
