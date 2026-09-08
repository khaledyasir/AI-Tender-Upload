/* Auth (temporary local gate — real auth comes from the TenderJo company
   database / employee accounts later). Importing this module also installs the
   fetch interceptor, so it must be imported before any /api call. */

const TOKEN_KEY = "tjo_token";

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

export const clearToken = () => {
  try {
    localStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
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
