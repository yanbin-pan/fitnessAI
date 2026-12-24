import { useSyncExternalStore } from "react";

// Swipe to repeat (2026-12-24, replacing copy and paste): a meal card swiped right is logged again today, and one swiped
// left offers Copy to… another day and Delete. Kept here: the "Added · Undo" toast that follows a repeat, which entry
// card is swiped open (one at a time), and whether the swipe hint has been learned.

export interface Repeated {
  /** The new entries, which Undo deletes. */
  ids: string[];
  /** The day they went to. */
  date: string;
}

type Listener = () => void;

function store<T>(initial: T) {
  let value = initial;
  const listeners = new Set<Listener>();
  return {
    get: () => value,
    set(next: T) {
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const toast = store<Repeated | null>(null);
const open = store<string | null>(null);

let toastTimer: ReturnType<typeof setTimeout> | null = null;

/** Shows "Added to … · Undo" for a few seconds. */
export function showRepeated(repeated: Repeated | null): void {
  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = repeated ? setTimeout(() => toast.set(null), 5000) : null;
  toast.set(repeated);
}

export function useRepeated(): Repeated | null {
  return useSyncExternalStore(toast.subscribe, toast.get);
}

/** The entry card swiped open to show Copy to… and Delete; opening one closes any other. */
export function useOpenCard(): string | null {
  return useSyncExternalStore(open.subscribe, open.get);
}

export function setOpenCard(id: string | null): void {
  open.set(id);
}

const HINT_KEY = "swipe-repeat-hint";
/** The hint nudges a card this many times at most, and stops for good after the first swipe. */
const HINT_TIMES = 3;

function hintCount(): number {
  try {
    return Number(localStorage.getItem(HINT_KEY) ?? 0) || 0;
  } catch {
    return HINT_TIMES;
  }
}

let hintShownThisVisit = false;

/** Whether to nudge the newest card once on this visit, to show that it slides. Counts the nudge when it says yes. */
export function takeSwipeHint(): boolean {
  if (hintShownThisVisit) return false;
  const count = hintCount();
  if (count >= HINT_TIMES) return false;
  hintShownThisVisit = true;
  try {
    localStorage.setItem(HINT_KEY, String(count + 1));
  } catch {
    // Private browsing: it nudges once per visit.
  }
  return true;
}

/** A swipe was made, so the hint has done its job. */
export function swipeLearned(): void {
  try {
    localStorage.setItem(HINT_KEY, String(HINT_TIMES));
  } catch {
    // As above.
  }
}

function reducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/**
 * Brings new cards into view and flashes them (2026-12-24): on the day on screen a repeat lands at the bottom of the
 * chat, so show where it went. Waits a frame for the day's new view to render.
 */
export function showNewCards(ids: string[]): void {
  requestAnimationFrame(() => {
    const cards = ids
      .map((id) => document.querySelector<HTMLElement>(`[data-entry-id="${CSS.escape(id)}"]`))
      .filter((card): card is HTMLElement => card !== null);
    cards[0]?.scrollIntoView?.({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
    for (const card of cards) {
      card.classList.remove("just-pasted");
      // Restarts the animation when the same card is shown again.
      void card.offsetWidth;
      card.classList.add("just-pasted");
      card.addEventListener("animationend", () => card.classList.remove("just-pasted"), { once: true });
    }
  });
}

/**
 * A copy of the card flies up into the day bar's › button, which gives a little bump (2026-12-24): repeating from an
 * earlier day sends the meal to today, which is not on screen, so show where it went.
 */
export function flyToToday(card: HTMLElement | null): void {
  const target = document.querySelector<HTMLElement>("[data-day-next]");
  if (!card || !target || reducedMotion() || typeof card.animate !== "function") return;
  const from = card.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  const ghost = card.cloneNode(true) as HTMLElement;
  ghost.removeAttribute("id");
  ghost.setAttribute("aria-hidden", "true");
  Object.assign(ghost.style, {
    position: "fixed",
    left: `${from.left}px`,
    top: `${from.top}px`,
    width: `${from.width}px`,
    height: `${from.height}px`,
    margin: "0",
    zIndex: "60",
    pointerEvents: "none",
    transformOrigin: "center",
  });
  document.body.appendChild(ghost);
  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = to.top + to.height / 2 - (from.top + from.height / 2);
  const flight = ghost.animate(
    [
      { transform: "translate(0, 0) scale(1)", opacity: 1 },
      { transform: `translate(${dx * 0.35}px, ${dy * 0.5}px) scale(0.6)`, opacity: 0.95, offset: 0.45 },
      { transform: `translate(${dx}px, ${dy}px) scale(0.08)`, opacity: 0.2 },
    ],
    { duration: 520, easing: "cubic-bezier(0.55, 0, 0.75, 0)" },
  );
  const land = () => {
    ghost.remove();
    target.animate?.([{ transform: "scale(1)" }, { transform: "scale(1.22)" }, { transform: "scale(1)" }], { duration: 320, easing: "ease-out" });
  };
  flight.onfinish = land;
  flight.oncancel = () => ghost.remove();
}
