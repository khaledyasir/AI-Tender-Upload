/* Auth, multi-user, DB-backed (server/index.mjs + server/lib/user-auth.mjs). Importing
   this module also installs the fetch interceptor, so it must be imported
   before any /api call. */

export type Role = "viewer" | "editor" | "admin";
const ROLE_RANK: Record<Role, number> = { viewer: 1, editor: 2, admin: 3 };
// Client-side gating is UX only (hide buttons that would just 403), the
// server enforces the real boundary on every write/delete/admin route.
export const hasRole = (role: Role | "", min: Role) => ROLE_RANK[(role || "viewer") as Role] >= ROLE_RANK[min];

const TOKEN_KEY = "tjo_token";
const USER_KEY = "tjo_user";
const ROLE_KEY = "tjo_role";

export const getToken = (): string => {
  try {
    return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
};

export const setToken = (t: string, remember: boolean) => {
  try {
    (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, t);
    (remember ? sessionStorage : localStorage).removeItem(TOKEN_KEY);
  } catch {
    /* storage blocked */
  }
};

export const getUser = (): string => {
  try {
    return localStorage.getItem(USER_KEY) || sessionStorage.getItem(USER_KEY) || "";
  } catch {
    return "";
  }
};

export const setUser = (u: string, remember: boolean) => {
  try {
    (remember ? localStorage : sessionStorage).setItem(USER_KEY, u);
    (remember ? sessionStorage : localStorage).removeItem(USER_KEY);
  } catch {
    /* storage blocked */
  }
};

export const getRole = (): Role => {
  try {
    return ((localStorage.getItem(ROLE_KEY) || sessionStorage.getItem(ROLE_KEY) || "viewer") as Role);
  } catch {
    return "viewer";
  }
};

export const setRole = (r: string, remember: boolean) => {
  try {
    (remember ? localStorage : sessionStorage).setItem(ROLE_KEY, r);
    (remember ? sessionStorage : localStorage).removeItem(ROLE_KEY);
  } catch {
    /* storage blocked */
  }
};

const AVATAR_KEY = "tjo_avatar";

// Until real company accounts (with real profile photos) are connected, a
// picture set here is a local stand-in stored client-side, not sent anywhere.
export const getAvatar = (): string => {
  try {
    return localStorage.getItem(AVATAR_KEY) || "";
  } catch {
    return "";
  }
};

export const setAvatar = (dataUrl: string) => {
  try {
    localStorage.setItem(AVATAR_KEY, dataUrl);
  } catch {
    /* storage blocked / quota exceeded */
  }
};

// Downscale + re-encode a chosen photo client-side so it stores as a few KB
// instead of a multi-MB phone photo. No dependency, canvas is native.
export function readAvatarFile(file: File, maxSize = 160): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("could not read the file"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("not a readable image"));
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("canvas unsupported"));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

export const clearToken = () => {
  try {
    localStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    sessionStorage.removeItem(USER_KEY);
    localStorage.removeItem(ROLE_KEY);
    sessionStorage.removeItem(ROLE_KEY);
    localStorage.removeItem(AVATAR_KEY);
  } catch {
    /* ignore */
  }
};

// Attach the bearer token to every /api request and bounce to the login screen
// on a 401 (e.g. after the API restarts and forgets the session).
const _origFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url =
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const isApi = url.startsWith("/api/") || /\/\/[^/]+\/api\//.test(url);
  const isLogin = url.endsWith("/api/login");
  if (isApi && !isLogin) {
    init = { ...init, headers: { ...(init?.headers || {}), Authorization: `Bearer ${getToken()}` } };
  }
  const res = await _origFetch(input, init);
  if (isApi && !isLogin && res.status === 401) {
    clearToken();
    location.reload();
  }
  return res;
};

// Countries this account is limited to ([] = all). Set at sign-in and from /api/me before the app shows;
// the server enforces it too, this only hides what would be refused.
let allowedCountries: string[] = [];
export const setAllowedCountries = (c: unknown) => {
  allowedCountries = Array.isArray(c) ? c.filter((x): x is string => typeof x === "string") : [];
};
export const onlyAllowed = <T extends { code: string }>(list: T[]) => {
  const shown = allowedCountries.length ? list.filter((c) => allowedCountries.includes(c.code)) : list;
  return shown.length ? shown : list;
};
