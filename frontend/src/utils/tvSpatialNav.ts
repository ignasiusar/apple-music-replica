export function moveSpatialFocus(dir: "left" | "right" | "up" | "down"): boolean {
  if (typeof document === "undefined") return false;
  const items = Array.from(
    document.querySelectorAll<HTMLElement>("[data-focusable]:not([disabled])"),
  ).filter((el) => {
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden" && el.offsetParent !== null;
  });
  if (items.length === 0) return false;

  const cur = document.activeElement as HTMLElement | null;
  if (!cur || !items.includes(cur)) {
    items[0].focus({ preventScroll: false });
    items[0].scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
    return true;
  }

  const c = cur.getBoundingClientRect();
  const cx = c.left + c.width / 2;
  const cy = c.top + c.height / 2;
  let best: { el: HTMLElement; score: number } | null = null;

  for (const el of items) {
    if (el === cur) continue;
    const r = el.getBoundingClientRect();
    const dx = r.left + r.width / 2 - cx;
    const dy = r.top + r.height / 2 - cy;
    const inDir =
      (dir === "right" && dx > 8) ||
      (dir === "left" && dx < -8) ||
      (dir === "down" && dy > 8) ||
      (dir === "up" && dy < -8);
    if (!inDir) continue;
    const primary = dir === "left" || dir === "right" ? Math.abs(dx) : Math.abs(dy);
    const secondary = dir === "left" || dir === "right" ? Math.abs(dy) : Math.abs(dx);
    const score = primary + secondary * 2;
    if (!best || score < best.score) {
      best = { el, score };
    }
  }

  if (!best) return false;
  best.el.focus({ preventScroll: false });
  best.el.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  return true;
}
