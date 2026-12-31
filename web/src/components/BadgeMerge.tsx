import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { tapHaptic } from "../haptics.ts";

// Merging by hand (2026-12-08 sport badges; 2026-12-31 the log's cards too): hold a badge until it lifts, drag it onto another and let go. While it is
// held it follows the finger as a ghost, the other badges sway to say they take it, and the one under the finger
// swells with a ring. On release over one, the ghost tucks in behind it like a second card and the merge goes to the
// server; anywhere else, it glides home. A short press is still a tap that opens the badge's panel.

/** How long a press must stay still before the badge lifts. */
export const HOLD_MS = 380;
/** How far a finger may wander while pressing before it counts as a scroll instead. */
const SLOP = 8;
/** Extra reach around each badge when looking for the one under the finger. */
const REACH = 14;
/** How long the ghost takes to fly into the badge it joins, or back home. */
export const SETTLE_MS = 320;
/** Where the disc behind a badge of several peeks out, and where a joining badge tucks in. */
export const STACK = { x: 6, y: -6 };

export interface MergeDrag {
  key: string;
  /** The finger, in window coordinates. */
  x: number;
  y: number;
  /** The badge it would join if let go now. */
  over: string | null;
  /** Where the held badge sits, for the ghost's way home. */
  home: { x: number; y: number };
  /** After the release: flying into `over` (join) or back home. */
  settling: "join" | "home" | null;
}

interface Press {
  key: string;
  pointerId: number;
  x: number;
  y: number;
  timer: ReturnType<typeof setTimeout>;
}

function centre(el: Element): { x: number; y: number } {
  const box = el.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/** The badge under the finger, other than the held one. */
function badgeAt(x: number, y: number, held: string, badges: Map<string, HTMLElement>, reach: number): string | null {
  for (const [key, el] of badges) {
    if (key === held) continue;
    const box = el.getBoundingClientRect();
    if (x >= box.left - reach && x <= box.right + reach && y >= box.top - reach && y <= box.bottom + reach) return key;
  }
  return null;
}

/** How many drags are lifted right now, anywhere on the page: a card's own swipe stands aside while one is (2026-12-31). */
let lifted = 0;
export function mergeDragActive(): boolean {
  return lifted > 0;
}

/** px from the top or bottom of the window where a held card starts scrolling the page; the bottom bars cover ~9rem. */
const EDGE = 90;
const BOTTOM_BARS = 150;

export interface MergeOptions {
  /** Extra reach around each target, in px. */
  reach?: number;
  /** Where a joining ghost tucks in, from the target's centre. */
  tuck?: { x: number; y: number };
  /** Scroll the page near its top and bottom edges while one is held (long lists, such as the log). */
  autoscroll?: boolean;
}

export function useBadgeMerge(onMerge: (from: string, into: string) => void, options: MergeOptions = {}) {
  const reach = options.reach ?? REACH;
  const tuck = options.tuck ?? STACK;
  const opts = useRef(options);
  opts.current = options;
  const [drag, setDrag] = useState<MergeDrag | null>(null);
  const live = useRef<MergeDrag | null>(null);
  const press = useRef<Press | null>(null);
  const badges = useRef(new Map<string, HTMLElement>());
  // A press that became a drag must not also open the badge's panel.
  const swallowClick = useRef(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const merge = useRef(onMerge);
  merge.current = onMerge;

  const frame = useRef(0);
  const update = (next: MergeDrag | null) => {
    if (!live.current && next) lifted += 1;
    if (live.current && !next) lifted = Math.max(0, lifted - 1);
    live.current = next;
    setDrag(next);
  };

  // While a badge is held the page must not scroll under it. iOS only lets a touchmove be cancelled from a listener
  // that is not passive, which React's are; and since the finger stayed still to lift it, no scroll has started yet.
  useEffect(() => {
    const block = (event: TouchEvent) => {
      if (live.current && event.cancelable) event.preventDefault();
    };
    // Once lifted the badge follows the finger wherever it goes, so the drag listens on the whole page.
    const move = (event: PointerEvent) => {
      const current = live.current;
      if (!current || current.settling) return;
      followRef.current(event.clientX, event.clientY);
    };
    const up = () => releaseRef.current();
    const cancel = () => {
      if (live.current && !live.current.settling) live.current = { ...live.current, over: null };
      releaseRef.current();
    };
    document.addEventListener("touchmove", block, { passive: false });
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", cancel);
    return () => {
      document.removeEventListener("touchmove", block);
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", cancel);
      if (press.current) clearTimeout(press.current.timer);
      for (const timer of timers.current) clearTimeout(timer);
      cancelAnimationFrame(frame.current);
      if (live.current) lifted = Math.max(0, lifted - 1);
    };
  }, []);

  /** Where the finger is now, and which target is under it. */
  function follow(x: number, y: number) {
    const current = live.current;
    if (!current || current.settling) return;
    const over = badgeAt(x, y, current.key, badges.current, reach);
    if (over !== current.over && over) tapHaptic();
    update({ ...current, x, y, over });
  }
  const followRef = useRef(follow);
  followRef.current = follow;

  /** Near an edge, scroll the page a little each frame while one is held, so a card far down can be reached. */
  const autoscroll = () => {
    const current = live.current;
    const page = typeof document === "undefined" ? null : document.scrollingElement;
    if (!current || current.settling || !page) return;
    const top = current.y - EDGE;
    const bottom = current.y - (window.innerHeight - BOTTOM_BARS - EDGE);
    const speed = top < 0 ? Math.max(-14, top / 6) : bottom > 0 ? Math.min(14, bottom / 6) : 0;
    if (speed !== 0) {
      const before = page.scrollTop;
      page.scrollTop = before + speed;
      if (page.scrollTop !== before) followRef.current(current.x, current.y);
    }
    frame.current = requestAnimationFrame(autoscroll);
  };

  const later = (ms: number, run: () => void) => {
    timers.current.push(setTimeout(run, ms));
  };

  const release = () => {
    const current = live.current;
    if (!current || current.settling) return;
    if (current.over) {
      const { key, over } = current;
      tapHaptic();
      update({ ...current, settling: "join" });
      later(SETTLE_MS, () => {
        update(null);
        merge.current(key, over);
      });
    } else {
      update({ ...current, settling: "home" });
      later(SETTLE_MS, () => update(null));
    }
  };

  const releaseRef = useRef(release);
  releaseRef.current = release;

  const bind = (key: string, enabled: boolean) => ({
    ref: (el: HTMLElement | null) => {
      if (el) badges.current.set(key, el);
      else badges.current.delete(key);
    },
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (!enabled || live.current || (event.pointerType === "mouse" && event.button !== 0)) return;
      const target = event.currentTarget;
      const pointerId = event.pointerId;
      const timer = setTimeout(() => {
        const pressed = press.current;
        press.current = null;
        if (!pressed) return;
        try {
          target.setPointerCapture?.(pointerId);
        } catch {
          // The pointer has gone; the drag still follows the window's events.
        }
        swallowClick.current = true;
        tapHaptic();
        update({ key, x: pressed.x, y: pressed.y, over: null, home: centre(target), settling: null });
        if (opts.current.autoscroll) {
          cancelAnimationFrame(frame.current);
          frame.current = requestAnimationFrame(autoscroll);
        }
      }, HOLD_MS);
      press.current = { key, pointerId, x: event.clientX, y: event.clientY, timer };
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      const pressed = press.current;
      if (pressed && pressed.pointerId === event.pointerId) {
        if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > SLOP) {
          clearTimeout(pressed.timer);
          press.current = null;
        } else {
          pressed.x = event.clientX;
          pressed.y = event.clientY;
        }
        return;
      }
    },
    onPointerUp: () => {
      if (press.current) {
        clearTimeout(press.current.timer);
        press.current = null;
      }
    },
    onPointerCancel: () => {
      if (press.current) {
        clearTimeout(press.current.timer);
        press.current = null;
      }
    },
    onContextMenu: (event: { preventDefault: () => void }) => {
      // A long press would otherwise open the browser's menu.
      if (enabled) event.preventDefault();
    },
  });

  /** True once: the click that ends a drag. */
  const swallow = () => {
    if (!swallowClick.current) return false;
    swallowClick.current = false;
    return true;
  };

  /** Where the ghost should be drawn: the finger, or where it is flying to after the release. */
  const ghostAt = (current: MergeDrag): { x: number; y: number } => {
    if (current.settling === "home") return current.home;
    if (current.settling === "join" && current.over) {
      const el = badges.current.get(current.over);
      if (el) {
        const at = centre(el);
        return { x: at.x + tuck.x, y: at.y + tuck.y };
      }
    }
    return { x: current.x, y: current.y };
  };

  return { drag, bind, swallow, ghostAt };
}
