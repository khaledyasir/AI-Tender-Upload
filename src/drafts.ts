/* In-progress tender edits, autosaved to localStorage so a crash/refresh mid-edit
   doesn't lose work. Cleared automatically once a save round-trips (200 OK), or
   manually via "Clear local cache" on the Profile page. */

const PREFIX = "tjo_draft_";

export function saveDraft(tenderId: number, edits: Record<string, unknown>) {
  try {
    localStorage.setItem(PREFIX + tenderId, JSON.stringify(edits));
  } catch {
    /* storage blocked / quota exceeded — draft just won't survive a crash */
  }
}

export function loadDraft(tenderId: number): Record<string, unknown> | null {
  try {
    const raw = localStorage.getItem(PREFIX + tenderId);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearDraft(tenderId: number) {
  try {
    localStorage.removeItem(PREFIX + tenderId);
  } catch {
    /* ignore */
  }
}

// Wipes every draft (Profile page's "Clear local cache" action).
export function clearDrafts(): number {
  let n = 0;
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(PREFIX)) {
        localStorage.removeItem(key);
        n++;
      }
    }
  } catch {
    /* ignore */
  }
  return n;
}
