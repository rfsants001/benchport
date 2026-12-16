import { useLayoutEffect, useRef, useSyncExternalStore } from "react";

const systemMotion = matchMedia("(prefers-reduced-motion: reduce)");
const easing = "cubic-bezier(.2, .75, .25, 1)";
const motionId = "benchport-layout";

function subscribe(listener: () => void) {
  systemMotion.addEventListener("change", listener);
  return () => systemMotion.removeEventListener("change", listener);
}

export function useMotionPreference(reduced: boolean) {
  const systemReduced = useSyncExternalStore(subscribe, () => systemMotion.matches);
  const disabled = reduced || systemReduced;

  useLayoutEffect(() => {
    document.documentElement.dataset.reduceMotion = String(disabled);
    if (disabled) {
      // CSS handles transitions and keyframes. Cancel only our own layout effects.
      for (const effect of document.getAnimations?.() ?? []) {
        if (effect.id === motionId) effect.cancel();
      }
    }
  }, [disabled]);

  return disabled;
}

function motionAllowed() {
  return !systemMotion.matches && document.documentElement.dataset.reduceMotion !== "true";
}

// Use actual button positions so compact mode, zoom and wrapped text keep the marker aligned.
export function useRouteMarker(page: string) {
  const nav = useRef<HTMLElement>(null);
  const previous = useRef<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    const active = nav.current?.querySelector<HTMLButtonElement>('[aria-current="page"]');
    const from = previous.current;
    previous.current = active ?? null;
    if (!from || !active || from === active || !motionAllowed() || !active.offsetHeight) return;
    const offset = from.offsetTop + from.offsetHeight / 2 - active.offsetTop - active.offsetHeight / 2;
    active
      .querySelector(".route-marker")
      ?.animate?.([{ transform: `translateY(${offset}px) scaleY(1.6)` }, { transform: "none" }], {
        id: motionId,
        duration: 225,
        easing,
      });
  }, [page]);

  return nav;
}

// Take a snapshot only on explicit layout changes, never on terminal or polling updates.
// Keyed rows stay mounted so inputs, focus, selection and scroll position are preserved.
export function useListMotion<T extends HTMLElement>(selector: string) {
  const container = useRef<T>(null);
  const before = useRef(new Map<HTMLElement, DOMRect>());

  function measure() {
    const root = container.current;
    before.current.clear();
    if (!root || !motionAllowed()) return;
    for (const row of root.querySelectorAll<HTMLElement>(selector)) {
      const rect = row.getBoundingClientRect();
      if (rect.top > window.innerHeight) break;
      if (rect.height && rect.bottom > 0) before.current.set(row, rect);
    }
  }

  useLayoutEffect(() => {
    const positions = before.current;
    if (!positions.size) return;
    const moves: [HTMLElement, number, number][] = [];
    if (motionAllowed()) {
      for (const row of positions.keys()) {
        for (const effect of row.getAnimations?.() ?? []) {
          if (effect.id === motionId) effect.cancel();
        }
      }
      for (const [row, start] of positions) {
        if (!row.isConnected) continue;
        const end = row.getBoundingClientRect();
        if (!end.height || end.bottom < 0 || end.top > window.innerHeight) continue;
        // On grid → list, translating a newly widened row could create a horizontal scrollbar.
        const x = Math.min(start.left - end.left, Math.max(0, start.right - end.right));
        const y = start.top - end.top;
        if (Math.abs(x) + Math.abs(y) >= 1) moves.push([row, x, y]);
      }
    }
    positions.clear();
    for (const [row, x, y] of moves) {
      row.animate?.([{ translate: `${x}px ${y}px` }, { translate: "0 0" }], {
        id: motionId,
        duration: 210,
        easing,
      });
    }
  });

  return { container, measure };
}
