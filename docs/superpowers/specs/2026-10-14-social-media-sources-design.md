# Social media sources (Facebook & Instagram) — design

Status: draft for review · 2026-10-14

## Goal

Let bookmark batches and scheduled runs accept Facebook and Instagram links (a single post, or a page/profile) and turn tender posts into the same review rows as any other source. Handle (1) login walls and (2) posts that are only a picture with no tender wording in the caption.

Non-goals: Telegram / X / LinkedIn, solving CAPTCHAs, cookie-paste UI, the official Graph API (only covers pages the operator owns).

## Constraints & risks (stated up front)

- Both platforms forbid automated access. The operator accepts this and should use a dedicated throwaway account. The account can be checkpointed or banned.
- Their markup changes often; selectors will need occasional maintenance. Live scraping cannot be covered by automated tests.
- Credentials are sensitive: stored encrypted, write-only from the UI, never logged.

## Components

### 1. `server/lib/social.mjs` (new, pure helpers + orchestration)

- `socialPlatform(url)` → `'facebook' | 'instagram' | null` (facebook.com, fb.com, fb.watch, m./web. variants, instagram.com).
- `isLoginWall({ url, title, bodyText, hasPostContent })` → boolean. URL contains `/login`, `checkpoint`, `/accounts/login`, or login-form / "Log in to continue" text (English + Arabic) **and** no post content found.
- `dismissLoginPopup(page)` — tried in order, stopping as soon as post content is readable:
  1. `Escape`
  2. click the dialog's close / "Not now" control (`[aria-label="Close"|"إغلاق"]`, "Not now", "ليس الآن")
  3. click the empty backdrop at the side of the page (a point near the left edge, outside the dialog)
- `parsePosts(html/page)` → `{ permalink, caption, images[], publishedAt }[]` (single post → one entry; page/profile → newest N after scrolling).
- Session + credential store (see §3) and `ensureSession(platform)` (see §2).

### 2. Extraction flow (hook in `extractTenderFromUrl`)

When `socialPlatform(url)` is set, use the social path instead of the generic list/detail pipeline:

1. Render in the existing Playwright setup (same SSRF guard and egress proxy), loading the saved session for that platform if one exists.
2. If a wall appears: run `dismissLoginPopup`. If post content is now readable, continue.
3. Still walled → genuine login required:
   - Credentials saved and not in cooldown → `ensureSession` logs in (below), then the original link is retried **once**.
   - No credentials → fail the link with `Login required — add a <Platform> account in Sources admin, or upload a screenshot of the post`.
4. Extract posts. Page/profile: scroll a few rounds, collect permalinks, process the newest posts (cap 15 per link), one at a time with a 4–8 s pause between posts. Single post: just that post.
5. Per post: caption → `llmExtract` as text. **Image handling:** if the caption is empty, short, or the text pass found no tender, send up to 4 of the post's images (filtered by size, avatars/icons dropped) through the existing `extractFromImages` vision path. A non-tender image yields nothing and the post is skipped.
6. Row fields: `sourceUrl` = post permalink; downloaded images are attached as the tender's attachments; the post timestamp feeds the existing date filter (undated posts kept, as today). Existing `dedupeKey` / `isJunkRow` apply.

`ensureSession(platform)`:
- Open the platform's login page, fill the saved username/password, submit.
- Success = the platform's session cookie exists (`c_user` for Facebook, `sessionid` for Instagram). Save `storageState` encrypted; later runs reuse it so the account is not logged in on every run.
- Checkpoint / 2FA / CAPTCHA / "suspicious login" (URL or text) → do **not** retry. Record status `needs_verification` and fail the link with `<Platform> needs manual verification — complete it in a normal browser, then press "Test login" in Sources admin`.
- Wrong password → status `bad_credentials`.
- After any failed login: cooldown of 6 h (or until an admin re-saves credentials / presses Test login) to avoid account lockouts.

Errors surface as ordinary failed links, so they appear in the bookmark queue's failed list and can be re-run.

### 3. Storage & config

- `.env`: `SOCIAL_SESSION_KEY` (32-byte hex). Without it the credentials feature is disabled (A: detect-and-fail still works).
- `.social/<platform>.enc` (outside `data/`, which the API serves statically) — AES-256-GCM of `{ username, password, storageState, status, lastLoginAt, lastError }`. The directory is git-ignored (`SOCIAL_DIR` overrides it).
- Passwords are never returned by any endpoint.

### 4. API (admin role)

| Route | Purpose |
|---|---|
| `GET /api/social` | per platform: `{ configured, username, status, lastLoginAt, lastError }` — no password |
| `PUT /api/social/:platform` | save `{ username, password }`; clears cooldown and cached session |
| `POST /api/social/:platform/test` | attempt a login now, return the resulting status |
| `DELETE /api/social/:platform` | remove credentials and session |

### 5. UI

A "Social accounts" strip in Sources admin (admin only), one row per platform: username, status chip (`Connected` / `Needs verification` / `Wrong password` / `Not set`), last login time, and buttons Save credentials (password field is write-only), Test login, Disconnect. No other UI changes — batch results use the existing failed-link list with full error messages on hover.

## Testing

Automated (`npm test`): `socialPlatform`; `isLoginWall` on sample strings (EN/AR, popup-over-content vs real wall); credential/session encrypt–decrypt round-trip and key-missing behaviour; `parsePosts` on saved HTML fixtures; API routes reject non-admins and never echo the password. Manual: one real post and one profile per platform, an image-only post, an expired session, a wrong password.

## Open items

- Selector fixtures must be captured from real pages during implementation.
- Cooldown length (6 h) and post cap (15) are starting values, easy to tune.
