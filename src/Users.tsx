import { FormEvent, Fragment, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, KeyRound, Loader, Plus, ShieldCheck, ShieldAlert, Eye, UserX, UserCheck, Trash2 } from "lucide-react";
import { Select } from "./Select";
import { CountryAccess } from "./CountryAccess";
import { askConfirm } from "./dialogs";
import { text, problemText, friendlyError } from "./lib";
import { getUser } from "./auth";

type Lang = "en" | "ar";
type Role = "viewer" | "editor" | "admin";

interface UserRow {
  id: number;
  username: string;
  role: Role;
  active: boolean;
  created_at: string;
  created_by: string;
  countries?: string[]; // [] = every country
}

// Short label for dropdowns/badges, plus what each role can and can't
// actually do, spelled out as concrete actions, not "read/write" jargon.
const ROLE_LABEL: Record<Role, { en: string; ar: string; icon: typeof Eye }> = {
  viewer: { en: "Viewer", ar: "مشاهد", icon: Eye },
  editor: { en: "Editor", ar: "محرر", icon: ShieldAlert },
  admin: { en: "Admin", ar: "مسؤول", icon: ShieldCheck },
};
const ROLE_CAN: Record<Role, { en: string; ar: string }> = {
  viewer: {
    en: "Can only look around: see every tender, source, and category. Cannot upload, edit, approve, or delete anything, every button that would change something is hidden or blocked.",
    ar: "يمكنه التصفح فقط: مشاهدة كل العطاءات والمصادر والفئات. لا يمكنه الرفع أو التعديل أو الاعتماد أو الحذف، كل زر قد يغيّر شيئاً مخفي أو ممنوع.",
  },
  editor: {
    en: "Everything a Viewer can, plus: upload images/documents, extract tenders from links, edit tender details, and publish/approve tenders. Cannot delete tenders, manage other users, or touch the API-usage / database-reset tools.",
    ar: "كل ما يستطيعه المشاهد، بالإضافة إلى: رفع الصور والمستندات، الاستخراج من الروابط، تعديل تفاصيل العطاء، واعتماد العطاءات. لا يمكنه حذف العطاءات أو إدارة مستخدمين آخرين أو أدوات الاستخدام/تصفير قاعدة البيانات.",
  },
  admin: {
    en: "Everything an Editor can, plus: delete tenders, create/edit/deactivate/delete user accounts, view API spending, and the database-reset tool.",
    ar: "كل ما يستطيعه المحرر، بالإضافة إلى: حذف العطاءات، إنشاء/تعديل/تعطيل/حذف حسابات المستخدمين، عرض تكلفة الاستخدام، وأداة تصفير قاعدة البيانات.",
  },
};

export function Users({ language }: { language: Lang }) {
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [error, setError] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<Role>("viewer");
  const [newCountries, setNewCountries] = useState<string[]>([]); // [] = every country
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const me = getUser();
  // Admin resets another user's password: one inline row at a time.
  const [resetId, setResetId] = useState<number | null>(null);
  const [resetPw, setResetPw] = useState("");
  const [resetMsg, setResetMsg] = useState("");

  const load = () => {
    fetch("/api/users")
      .then((r) => {
        if (!r.ok) throw new Error(r.status === 403 ? "forbidden" : problemText(r.status, undefined, language));
        return r.json();
      })
      .then((d: UserRow[]) => setUsers(d))
      .catch((e) => setError(e.message === "forbidden" ? "forbidden" : text(language, "Could not load users.", "تعذّر تحميل المستخدمين.")));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  const createUser = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFormError("");
    try {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: newUsername.trim(), password: newPassword, role: newRole, countries: newRole === "admin" ? [] : newCountries }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(problemText(res.status, data.error, language));
      setNewUsername("");
      setNewPassword("");
      setNewRole("viewer");
      setNewCountries([]);
      setFormOpen(false);
      load();
    } catch (err) {
      setFormError(friendlyError(err, language));
    } finally {
      setBusy(false);
    }
  };

  const patchUser = async (id: number, body: { role?: Role; active?: boolean; password?: string; countries?: string[] }) => {
    setError("");
    try {
      const res = await fetch(`/api/users/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(problemText(res.status, data.error, language));
      load();
      return true;
    } catch (err) {
      setError(friendlyError(err, language));
      return false;
    }
  };

  const submitReset = async (u: UserRow) => {
    if (resetPw.length < 8) return;
    if (await patchUser(u.id, { password: resetPw })) {
      setResetId(null);
      setResetPw("");
      setResetMsg(text(language, `New password set for "${u.username}". They were signed out everywhere.`, `تم تعيين كلمة مرور جديدة لـ "${u.username}" وتم تسجيل خروجه من كل مكان.`));
    }
  };

  const deleteUser = async (id: number, username: string) => {
    if (!(await askConfirm(text(language, `Delete user "${username}"? This can't be undone.`, `حذف المستخدم "${username}"؟ لا يمكن التراجع.`), true))) return;
    setError("");
    try {
      const res = await fetch(`/api/users/${id}`, { method: "DELETE" });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(problemText(res.status, data.error, language));
      load();
    } catch (err) {
      setError(friendlyError(err, language));
    }
  };

  if (error === "forbidden") {
    return (
      <div className="content-wrap users">
        <div className="api-error">
          <AlertCircle size={16} />
          <span>{text(language, "Admins only.", "للمسؤولين فقط.")}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="content-wrap users">
      <section className="hero">
        <div>
          <h1>{text(language, "Manage users", "إدارة المستخدمين")}</h1>
          <p>
            {text(
              language,
              "Each user gets exactly one role. See exactly what each one can and can't do below before assigning it.",
              "لكل مستخدم صلاحية واحدة فقط. اطّلع أدناه على ما يمكن وما لا يمكن لكل صلاحية فعله قبل إسنادها.",
            )}
          </p>
        </div>
        <button className="primary-button" onClick={() => setFormOpen((v) => !v)}>
          <Plus size={15} /> {text(language, "New user", "مستخدم جديد")}
        </button>
      </section>

      <section className="table-panel role-legend">
        {(Object.keys(ROLE_LABEL) as Role[]).map((r) => {
          const RoleIcon = ROLE_LABEL[r].icon;
          return (
            <div key={r} className="role-legend-item">
              <div className="role-legend-title">
                <RoleIcon size={14} /> <strong>{text(language, ROLE_LABEL[r].en, ROLE_LABEL[r].ar)}</strong>
              </div>
              <p>{text(language, ROLE_CAN[r].en, ROLE_CAN[r].ar)}</p>
            </div>
          );
        })}
      </section>

      {formOpen && (
        <section className="table-panel">
          <form className="user-form" onSubmit={createUser}>
            <label>
              {text(language, "Username", "اسم المستخدم")}
              <input dir="ltr" value={newUsername} onChange={(e) => setNewUsername(e.target.value)} minLength={3} maxLength={50} required />
            </label>
            <label>
              {text(language, "Password", "كلمة المرور")}
              <input dir="ltr" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} minLength={8} required autoComplete="new-password" />
            </label>
            <label>
              {text(language, "Role", "الصلاحية")}
              <Select value={newRole} onChange={(e) => setNewRole(e.target.value as Role)}>
                {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                  <option key={r} value={r}>{text(language, ROLE_LABEL[r].en, ROLE_LABEL[r].ar)}</option>
                ))}
              </Select>
            </label>
            <label>
              {text(language, "Countries this user can see", "الدول التي يمكن للمستخدم رؤيتها")}
              {newRole === "admin"
                ? <small className="ca-note">{text(language, "Admins always see every country.", "المسؤولون يرون كل الدول دائماً.")}</small>
                : <CountryAccess value={newCountries} onChange={setNewCountries} language={language} />}
            </label>
            <button className="primary-button" disabled={busy || newUsername.trim().length < 3 || newPassword.length < 8}>
              {busy ? text(language, "Creating…", "جارٍ الإنشاء…") : text(language, "Create user", "إنشاء المستخدم")}
            </button>
          </form>
          {formError && (
            <div className="api-error">
              <AlertCircle size={16} />
              <span>{formError}</span>
            </div>
          )}
        </section>
      )}

      {error && error !== "forbidden" && (
        <div className="api-error">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}
      {resetMsg && <p className="wl-parsed pw-ok"><CheckCircle2 size={14} /> {resetMsg}</p>}

      <section className="table-panel">
        {!users ? (
          <div className="empty-state"><Loader size={16} className="spin" /> {text(language, "Loading…", "جارٍ التحميل…")}</div>
        ) : (
          <table className="wl-table">
            <thead>
              <tr>
                <th>{text(language, "Username", "اسم المستخدم")}</th>
                <th>{text(language, "Role", "الصلاحية")}</th>
                <th>{text(language, "Countries", "الدول")}</th>
                <th>{text(language, "Status", "الحالة")}</th>
                <th>{text(language, "Created", "أُنشئ")}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const RoleIcon = ROLE_LABEL[u.role].icon;
                const isSelf = u.username === me;
                return (
                  <Fragment key={u.id}>
                  <tr className={!u.active ? "user-row-inactive" : ""}>
                    <td dir="ltr"><strong>{u.username}</strong>{isSelf && <span className="user-you"> ({text(language, "you", "أنت")})</span>}</td>
                    <td>
                      <Select
                        value={u.role}
                        disabled={isSelf}
                        onChange={(e) => patchUser(u.id, { role: e.target.value as Role })}
                      >
                        {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                          <option key={r} value={r}>{text(language, ROLE_LABEL[r].en, ROLE_LABEL[r].ar)}</option>
                        ))}
                      </Select>
                      <RoleIcon size={12} className="user-role-icon" />
                    </td>
                    <td>
                      {u.role === "admin"
                        ? <small className="ca-note">{text(language, "All countries", "كل الدول")}</small>
                        : <CountryAccess value={u.countries ?? []} onChange={(codes) => patchUser(u.id, { countries: codes })} language={language} />}
                    </td>
                    <td>{u.active ? text(language, "Active", "نشط") : text(language, "Deactivated", "معطّل")}</td>
                    <td>{new Date(u.created_at).toLocaleDateString()}</td>
                    <td className="user-row-actions">
                      {!isSelf && (
                        <>
                          <button
                            className="row-action row-action--icon"
                            title={text(language, "Reset password", "إعادة تعيين كلمة المرور")}
                            onClick={() => { setResetMsg(""); setResetPw(""); setResetId(resetId === u.id ? null : u.id); }}
                          >
                            <KeyRound size={14} />
                          </button>
                          <button
                            className="row-action row-action--icon"
                            title={u.active ? text(language, "Deactivate", "تعطيل") : text(language, "Reactivate", "إعادة تفعيل")}
                            onClick={() => patchUser(u.id, { active: !u.active })}
                          >
                            {u.active ? <UserX size={14} /> : <UserCheck size={14} />}
                          </button>
                          <button
                            className="row-action row-action--icon"
                            title={text(language, "Delete", "حذف")}
                            onClick={() => deleteUser(u.id, u.username)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                  {resetId === u.id && (
                    <tr className="user-reset-row">
                      <td colSpan={6}>
                        <form className="user-reset" onSubmit={(e) => { e.preventDefault(); submitReset(u); }}>
                          <KeyRound size={14} />
                          <span>{text(language, `New password for ${u.username}`, `كلمة مرور جديدة لـ ${u.username}`)}</span>
                          <input
                            dir="ltr" type="password" autoComplete="new-password" autoFocus minLength={8}
                            placeholder={text(language, "at least 8 characters", "٨ أحرف على الأقل")}
                            value={resetPw} onChange={(e) => setResetPw(e.target.value)}
                          />
                          <button className="primary-button" disabled={resetPw.length < 8}>{text(language, "Set password", "تعيين")}</button>
                          <button type="button" className="ghost-button" onClick={() => { setResetId(null); setResetPw(""); }}>{text(language, "Cancel", "إلغاء")}</button>
                        </form>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
