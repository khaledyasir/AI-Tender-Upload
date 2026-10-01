import { ReactNode, RefObject, useEffect, useLayoutEffect, useState, CSSProperties } from "react";
import { createPortal } from "react-dom";

/* Dropdown panel rendered in <body> with fixed positioning, anchored to a trigger.
   Inside a modal an absolutely-positioned panel is clipped by the modal's
   overflow; a portal is not. It opens below the trigger, flips above when there is
   more room there, and is sized to fit the viewport. */

type Props = {
  anchor: RefObject<HTMLElement | null>;
  panelRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
  minWidth?: number;
  maxHeight?: number;
};

export function FloatingPanel({ anchor, panelRef, children, minWidth = 380, maxHeight = 480 }: Props) {
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });

  useLayoutEffect(() => {
    const place = () => {
      const el = anchor.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const gap = 6;
      const pad = 12;
      const width = Math.min(Math.max(r.width, minWidth), vw - pad * 2);
      const left = Math.min(Math.max(pad, r.left), vw - width - pad);
      const below = vh - r.bottom - gap - pad;
      const above = r.top - gap - pad;
      const up = below < 280 && above > below;
      const room = Math.max(180, Math.min(maxHeight, up ? above : below));
      setStyle(
        up
          ? { left, width, bottom: vh - r.top + gap, maxHeight: room }
          : { left, width, top: r.bottom + gap, maxHeight: room },
      );
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true); // the modal body scrolls, not the window
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The panel is hidden until it has been positioned, and a hidden element can't take
  // focus (so `autoFocus` on the search box silently fails). Focus it once it's visible,
  // so typing goes straight into the search and Esc closes just the dropdown.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      panelRef.current?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, [panelRef]);

  return createPortal(
    <div ref={panelRef} className="cat-tree-panel cat-tree-panel--float" style={style}>
      {children}
    </div>,
    document.body,
  );
}
