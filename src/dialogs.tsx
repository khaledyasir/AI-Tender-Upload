import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, HelpCircle } from "lucide-react";
import "./dialogs.css";

/* In-app replacements for window.confirm / alert / prompt. Call from anywhere:
     if (!(await askConfirm("Delete it?"))) return;
     await askAlert("Something failed");
     if (!(await askTyped("Type DELETE to confirm", "DELETE"))) return;
   <DialogHost /> must be mounted once (see Root). */

type Req = { kind: "confirm" | "alert" | "typed"; message: string; word?: string; danger?: boolean; resolve: (v: boolean) => void };
let push: ((r: Req) => void) | null = null;

const isAr = () => document.querySelector(".app-shell")?.getAttribute("dir") === "rtl" || document.documentElement.lang === "ar";
const ask = (r: Omit<Req, "resolve">) =>
  new Promise<boolean>((resolve) => {
    // no host mounted (should not happen), fall back to the browser's own dialog rather than hang
    if (!push) return resolve(r.kind === "alert" ? (window.alert(r.message), true) : window.confirm(r.message));
    push({ ...r, resolve });
  });

export const askConfirm = (message: string, danger = false) => ask({ kind: "confirm", message, danger });
export const askAlert = async (message: string) => { await ask({ kind: "alert", message }); };
export const askTyped = (message: string, word: string) => ask({ kind: "typed", message, word, danger: true });

export function DialogHost() {
  const [queue, setQueue] = useState<Req[]>([]);
  const [typed, setTyped] = useState("");
  const okRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { push = (r) => setQueue((q) => [...q, r]); return () => { push = null; }; }, []);
  const cur = queue[0];
  // typed-confirmation dialogs start in the text box; the others start on the OK button
  useEffect(() => { setTyped(""); if (cur) setTimeout(() => (cur.kind === "typed" ? inputRef.current : okRef.current)?.focus(), 0); }, [cur]);
  if (!cur) return null;
  const ar = isAr();
  const done = (v: boolean) => { cur.resolve(v); setQueue((q) => q.slice(1)); };
  const canOk = cur.kind !== "typed" || typed.trim().toUpperCase() === (cur.word ?? "").toUpperCase();
  return createPortal(
    <div className="dlg-backdrop" dir={ar ? "rtl" : "ltr"} onMouseDown={() => cur.kind !== "typed" && done(false)} onKeyDown={(e) => { if (e.key === "Escape") done(false); }}>
      <div className="dlg" role="alertdialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
        <span className={`dlg-ico${cur.danger || cur.kind === "alert" ? " warn" : ""}`}>{cur.kind === "alert" ? <AlertCircle size={26} /> : <HelpCircle size={26} />}</span>
        <p>{cur.message}</p>
        {cur.kind === "typed" && (
          <input ref={inputRef} className="dlg-input" dir="ltr" autoComplete="off" value={typed} placeholder={cur.word} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && canOk) done(true); }} />
        )}
        <div className="dlg-actions">
          {cur.kind !== "alert" && <button type="button" className="dlg-cancel" onClick={() => done(false)}>{ar ? "إلغاء" : "Cancel"}</button>}
          <button ref={okRef} type="button" className={`dlg-ok${cur.danger ? " danger" : ""}`} disabled={!canOk} onClick={() => done(true)}>
            {cur.kind === "alert" ? (ar ? "حسناً" : "OK") : cur.danger ? (ar ? "حذف" : "Delete") : ar ? "تأكيد" : "Confirm"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
