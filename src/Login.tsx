import { FormEvent, useState } from "react";
import { AlertCircle, Lock } from "lucide-react";
import { friendlyError } from "./lib";
import { setToken, setUser, setRole } from "./auth";

export function Login({ onAuth }: { onAuth: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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
      const data = (await res.json().catch(() => ({}))) as { token?: string; user?: string; role?: string; error?: string };
      if (!res.ok || !data.token) throw new Error(data.error || "Invalid username or password");
      setToken(data.token, remember);
      setUser(data.user || username.trim(), remember);
      setRole(data.role || "viewer", remember);
      onAuth();
    } catch (err) {
      setError(friendlyError(err, "en", "Sign in did not work. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-screen">
      <form className="login-card" onSubmit={submit}>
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
        <h1>Intelligence Console</h1>
        <p className="login-sub">Sign in with your admin account.</p>

        <label>
          Username
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoFocus
            autoComplete="username"
          />
        </label>
        <label>
          Password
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
          Remember me on this device
        </label>

        {error && (
          <div className="login-error">
            <AlertCircle size={15} />
            <span>{error}</span>
          </div>
        )}

        <button className="primary-button full-width" disabled={busy || !username.trim() || !password}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
        <small className="login-foot">
          <Lock size={11} /> Access is limited to TenderJo staff with admin privileges.
        </small>
      </form>
    </div>
  );
}
