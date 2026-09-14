import { useEffect, useRef, useState } from "react";
import { ChevronDown, LogOut, User } from "lucide-react";
import { text } from "./lib";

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
  avatarUrl,
  onOpenProfile,
  onSignOut,
}: {
  language: "en" | "ar";
  username: string;
  avatarUrl: string;
  onOpenProfile: () => void;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const initial = (username || "?").trim().charAt(0).toUpperCase();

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
            <strong>{username || text(language, "Account", "الحساب")}</strong>
          </div>
          <button
            onClick={() => {
              setOpen(false);
              onOpenProfile();
            }}
          >
            <User size={15} /> {text(language, "Profile", "الملف الشخصي")}
          </button>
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
