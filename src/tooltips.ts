/* Replaces the browser's plain black tooltip. Any element with a title="" (or data-tip="") gets our
   styled tip instead: the title is moved into data-tip on first hover so the browser never shows its own. */

export function installTooltips() {
  const tip = document.createElement("div");
  tip.className = "tj-tip";
  document.body.appendChild(tip);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let current: HTMLElement | null = null;

  const hide = () => { clearTimeout(timer); current = null; tip.classList.remove("show"); };
  const show = (el: HTMLElement) => {
    const text = el.getAttribute("data-tip");
    if (!text) return;
    tip.textContent = text;
    tip.dir = getComputedStyle(el).direction;
    tip.style.left = "0px"; tip.style.top = "0px";
    tip.classList.add("show");
    const r = el.getBoundingClientRect();
    const w = tip.offsetWidth, h = tip.offsetHeight, m = 8;
    let left = r.left + r.width / 2 - w / 2;
    left = Math.max(m, Math.min(left, window.innerWidth - w - m));
    let top = r.top - h - 8;
    if (top < m) top = Math.min(r.bottom + 8, window.innerHeight - h - m);
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  };

  document.addEventListener("mouseover", (e) => {
    const el = (e.target as Element | null)?.closest?.("[title],[data-tip]") as HTMLElement | null;
    if (el === current) return;
    hide();
    if (!el) return;
    const title = el.getAttribute("title");
    if (title) {
      el.setAttribute("data-tip", title);
      if (!el.getAttribute("aria-label") && !el.textContent?.trim()) el.setAttribute("aria-label", title);
      el.removeAttribute("title");
    }
    current = el;
    timer = setTimeout(() => current === el && show(el), 350);
  });
  document.addEventListener("mouseout", (e) => {
    if (current && !current.contains((e as MouseEvent).relatedTarget as Node | null)) hide();
  });
  document.addEventListener("mousedown", hide, true);
  document.addEventListener("keydown", hide, true);
  window.addEventListener("scroll", hide, true);
}
