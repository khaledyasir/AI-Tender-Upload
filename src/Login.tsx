import { FormEvent, useState } from "react";
import { AlertCircle, Lock } from "lucide-react";
import { friendlyError, getLang, saveLang, text } from "./lib";
import { setToken, setUser, setRole, setAllowedCountries } from "./auth";

export function Login({ onAuth }: { onAuth: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [language, setLang] = useState<"en" | "ar">(getLang);
  const tr = (en: string, ar: string) => text(language, en, ar);
  const [logoBroken, setLogoBroken] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const data = (await res.json().catch(() => ({}))) as { token?: string; user?: string; role?: string; countries?: string[]; error?: string };
      if (!res.ok || !data.token) throw new Error(data.error || "Invalid username or password");
      setToken(data.token, remember);
      setUser(data.user || username.trim(), remember);
      setRole(data.role || "viewer", remember);
      setAllowedCountries(data.countries);
      onAuth();
    } catch (err) {
      setError(friendlyError(err, language, "Sign in did not work. Please try again.", "لم ينجح تسجيل الدخول. حاول مرة أخرى."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-screen" dir={language === "ar" ? "rtl" : "ltr"}>
      <form className="login-card" onSubmit={submit}>
        <button type="button" className="login-lang" onClick={() => { const l = language === "ar" ? "en" : "ar"; setLang(l); saveLang(l); }}>
          {language === "ar" ? "English" : "العربية"}
        </button>
        {logoBroken ? (
          <div className="login-logo">
            <span>T</span>
            <strong>Tender Intelligence</strong>
          </div>
        ) : (
          <img
            className="login-logo-img"
            src="/ti-logo.png"
            alt="Tender Intelligence"
            onError={() => setLogoBroken(true)}
          />
        )}
        <h1>{tr("Intelligence Console", "لوحة التحكم الذكية")}</h1>
        <p className="login-sub">{tr("Sign in with your account.", "سجّل الدخول بحسابك.")}</p>

        <label>
          {tr("Username", "اسم المستخدم")}
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoFocus
            autoComplete="username"
          />
        </label>
        <label>
          {tr("Password", "كلمة المرور")}
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </label>
        <label className="login-remember">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          {tr("Remember me on this device", "تذكّرني على هذا الجهاز")}
        </label>

        {error && (
          <div className="login-error">
            <AlertCircle size={15} />
            <span>{error}</span>
          </div>
        )}

        <button className="primary-button full-width" disabled={busy || !username.trim() || !password}>
          {busy ? tr("Signing in…", "جارٍ تسجيل الدخول…") : tr("Sign in", "تسجيل الدخول")}
        </button>
        <small className="login-foot">
          <Lock size={11} /> {tr("Access is limited to TenderJo staff.", "الدخول مقتصر على موظفي تندرجو.")}
        </small>
      </form>
    </div>
  );
}
