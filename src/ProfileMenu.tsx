import { useEffect, useRef, useState } from "react";
import { ChevronDown, LogOut, User, Gauge, Settings as SettingsIcon, Users as UsersIcon } from "lucide-react";
import { text, initials } from "./lib";
import { Role, hasRole } from "./auth";

const ROLE_LABEL: Record<Role, { en: string; ar: string }> = {
  viewer: { en: "Viewer", ar: "مشاهد" },
  editor: { en: "Editor", ar: "محرر" },
  admin: { en: "Admin", ar: "مسؤول" },
};

function Avatar({ avatarUrl, initial, className }: { avatarUrl: string; initial: string; className: string }) {
  return avatarUrl ? (
    <img className={className} src={avatarUrl} alt="" />
  ) : (
    <span className={className}>{initial}</span>
  );
}

export function ProfileMenu({
  language,
  username,
  role,
  avatarUrl,
  onOpenProfile,
  onOpenUsage,
  onOpenUsers,
  onOpenSettings,
  onSignOut,
}: {
  language: "en" | "ar";
  username: string;
  role: Role;
  avatarUrl: string;
  onOpenProfile: () => void;
  onOpenUsage: () => void;
  onOpenUsers: () => void;
  onOpenSettings: () => void;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const initial = initials(username);

  useEffect(() => {
    if (!open) return;
    const handlePointer = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  return (
    <div className="profile-menu" ref={ref}>
      <button
        className="profile-menu-button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={text(language, "Account", "الحساب")}
      >
        <Avatar avatarUrl={avatarUrl} initial={initial} className="profile-avatar" />
        <strong>{username || text(language, "Account", "الحساب")}</strong>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="profile-menu-dropdown">
          <div className="profile-menu-who">
            <Avatar avatarUrl={avatarUrl} initial={initial} className="profile-avatar profile-avatar-lg" />
            <div>
              <strong>{username || text(language, "Account", "الحساب")}</strong>
              <span className="profile-menu-role">{text(language, ROLE_LABEL[role].en, ROLE_LABEL[role].ar)}</span>
            </div>
          </div>
          <button
            onClick={() => {
              setOpen(false);
              onOpenProfile();
            }}
          >
            <User size={15} /> {text(language, "Profile", "الملف الشخصي")}
          </button>
          {hasRole(role, "admin") && (
            <>
              <button
                onClick={() => {
                  setOpen(false);
                  onOpenUsage();
                }}
              >
                <Gauge size={15} /> {text(language, "API usage", "استخدام الواجهة")}
              </button>
              <button
                onClick={() => {
                  setOpen(false);
                  onOpenUsers();
                }}
              >
                <UsersIcon size={15} /> {text(language, "Manage users", "إدارة المستخدمين")}
              </button>
              <button
                onClick={() => {
                  setOpen(false);
                  onOpenSettings();
                }}
              >
                <SettingsIcon size={15} /> {text(language, "Settings", "الإعدادات")}
              </button>
            </>
          )}
          <button
            className="profile-menu-signout"
            onClick={() => {
              setOpen(false);
              onSignOut();
            }}
          >
            <LogOut size={15} /> {text(language, "Sign out", "تسجيل الخروج")}
          </button>
        </div>
      )}
    </div>
  );
}
