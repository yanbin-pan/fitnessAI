import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, api } from "../api.ts";
import { dayLabel } from "../format.ts";
import { useT } from "../i18n/index.tsx";
import type { Messages } from "../i18n/en.ts";
import { Icon } from "../icons/Icon.tsx";
import { storeDay } from "../queries.ts";
import { flyToToday, setOpenCard, showNewCards, showRepeated, swipeLearned, takeSwipeHint, useOpenCard } from "../repeat.ts";
import { addDays } from "../shared.ts";
import type { DeleteResult, EntriesResult, Entry } from "../shared.ts";
import { mergeDragActive } from "./BadgeMerge.tsx";

/** How far a swipe right must go to log the meal again on release, and how far the card can be pulled at most. */
const REPEAT_AT = 84;
const PULL_MAX = 132;
/** How far a card slides left to show Copy to… and Delete, and how far a swipe must go to leave it open. */
const OPEN_AT = 112;
const OPEN_MIN = 44;
/** A flick faster than this (px per ms) opens or closes the card whatever its distance, as in the quick card. */
const FLICK = 0.11;
/** How many days back Copy to… offers, today included. */
const STRIP_DAYS = 7;

function reducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

export function actionFailure(error: unknown, t: Messages): string {
  return error instanceof ApiError && error.kind === "offline" ? t.day.actionOffline : t.day.actionFailed;
}

/**
 * Logs an entry again on a day, the same items and nutrition with no coach (so no tokens). On the day on screen the new
 * card is brought into view; sent to today from an earlier day, a copy of the card flies into the day bar's › button.
 * Either way "Added · Undo" shows for a few seconds.
 */
export function useRepeat(entry: Entry, viewDate: string, today: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ date }: { date: string; card?: HTMLElement | null }) =>
      api<EntriesResult>("/api/entries/copy", { json: { date, copies: [{ id: crypto.randomUUID(), from: entry.id }] } }),
    onMutate: ({ date, card }) => {
      // Straight away, so the gesture feels answered; the toast follows the server.
      if (date === today && viewDate !== today) flyToToday(card ?? null);
    },
    onSuccess: (result, { date }) => {
      storeDay(client, result.day);
      const ids = result.entries.map((e) => e.id);
      if (date === viewDate) showNewCards(ids);
      showRepeated({ ids, date });
    },
  });
}

/**
 * An entry card that slides (2026-12-24, design A of the copy and paste redesign): right to log the meal again today,
 * left to show Copy to… (a strip of the last week's days) and Delete. Vertical drags stay with the page, so it scrolls.
 */
export function SwipeEntry({ entry, viewDate, today, children }: { entry: Entry; viewDate: string; today: string; children: ReactNode }) {
  const t = useT();
  const client = useQueryClient();
  const openId = useOpenCard();
  const isOpen = openId === entry.id;
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [picking, setPicking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const front = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; from: number; horizontal: boolean | null; moved: boolean; at: number; lastX: number; ready: boolean } | null>(null);
  const swallowClick = useRef(false);
  const repeat = useRepeat(entry, viewDate, today);
  const remove = useMutation({
    mutationFn: () => api<DeleteResult>(`/api/entries/${entry.id}`, { method: "DELETE" }),
    onSuccess: (result) => {
      setOpenCard(null);
      storeDay(client, result.day);
    },
  });

  // Another card opened, or this one was closed from elsewhere: slide back and fold the extras away.
  useEffect(() => {
    if (isOpen || drag.current?.moved) return;
    setOffset(0);
    setPicking(false);
    setConfirming(false);
  }, [isOpen]);

  // The first card seen on a visit gives a little nudge, the first few visits, to show that it slides.
  useEffect(() => {
    const el = front.current;
    if (!el || typeof IntersectionObserver === "undefined" || reducedMotion()) return;
    const seen = new IntersectionObserver(
      (records) => {
        if (!records.some((r) => r.isIntersecting && r.intersectionRatio > 0.9)) return;
        seen.disconnect();
        if (!takeSwipeHint() || typeof el.animate !== "function") return;
        el.animate(
          [{ transform: "translateX(0)" }, { transform: "translateX(36px)", offset: 0.3 }, { transform: "translateX(0)", offset: 0.6 }, { transform: "translateX(0)" }],
          { duration: 1500, delay: 700, easing: "cubic-bezier(0.23, 1, 0.32, 1)", iterations: 1 },
        );
      },
      { threshold: [0.9] },
    );
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  // The days open below the card, often near the bottom of the screen: bring them clear of the chat bar.
  useEffect(() => {
    if (picking) strip.current?.scrollIntoView?.({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
  }, [picking]);

  const settle = (to: number) => {
    setOffset(to);
    if (to < 0) setOpenCard(entry.id);
    else if (openId === entry.id) setOpenCard(null);
    if (to === 0) {
      setPicking(false);
      setConfirming(false);
    }
  };

  const ready = offset >= REPEAT_AT;
  const againLabel = viewDate === today ? t.repeat.again : t.repeat.againToday;
  const days = Array.from({ length: STRIP_DAYS }, (_, i) => addDays(today, i - STRIP_DAYS + 1));
  const failure = repeat.isError ? actionFailure(repeat.error, t) : remove.isError ? actionFailure(remove.error, t) : null;

  return (
    // Clipped sideways only, so a card pulled aside never widens the page, while its raised shadow keeps room around it.
    <div className="-mx-4 overflow-x-clip px-4">
      <div className="relative">
        {/* Behind the card: Again on the left, shown by a swipe right; Copy to… and Delete on the right, by a swipe left. */}
        <div aria-hidden={offset === 0} className="pressed absolute inset-0 flex items-center justify-between rounded-2xl px-3" style={{ opacity: offset === 0 ? 0 : 1 }}>
          {/* Icon over a short label, so both fit in the strip the card uncovers before the point of no return. */}
          <span className="-ml-1 flex w-[4.75rem] flex-col items-center gap-1 text-center text-[11px] font-semibold leading-tight text-accent-ink" style={{ opacity: Math.min(1, Math.max(0, offset / 64)) }}>
            <span className={`flex h-9 w-9 items-center justify-center rounded-full transition-[background-color,transform] duration-150 ${ready ? "scale-110 bg-accent text-on-accent" : "raised-sm"}`}>
              <Icon name="repeat" size={18} />
            </span>
            {againLabel}
          </span>
          <span className="flex items-center gap-2">
            <button
              type="button"
              tabIndex={isOpen ? 0 : -1}
              aria-label={t.repeat.copyTo}
              aria-expanded={picking}
              onClick={() => {
                setConfirming(false);
                setPicking((was) => !was);
              }}
              className={`tap flex h-11 w-11 items-center justify-center rounded-full ${picking ? "pressed text-accent-ink" : "raised-sm text-ink"}`}
            >
              <Icon name="calendar_month" size={18} />
            </button>
            <button
              type="button"
              tabIndex={isOpen ? 0 : -1}
              aria-label={confirming ? t.repeat.confirmDelete : t.common.delete}
              disabled={remove.isPending}
              onClick={() => {
                if (!confirming) {
                  setPicking(false);
                  setConfirming(true);
                  return;
                }
                remove.mutate();
              }}
              className={`tap flex h-11 items-center justify-center gap-1 rounded-full text-sm font-semibold transition-[width,background-color] duration-200 disabled:opacity-50 ${confirming ? "w-24 bg-danger text-white" : "raised-sm w-11 text-danger"}`}
            >
              <Icon name="delete" size={18} />
              {confirming && t.common.delete}
            </button>
          </span>
        </div>
        <div
          ref={front}
          className="relative touch-pan-y transition-transform duration-300 ease-[cubic-bezier(0.23,1,0.32,1)]"
          style={{ transform: `translateX(${offset}px)`, transitionDuration: dragging ? "0ms" : undefined }}
          onPointerDown={(e) => {
            if (e.pointerType === "mouse" && e.button !== 0) return;
            drag.current = { x: e.clientX, y: e.clientY, from: offset, horizontal: null, moved: false, at: e.timeStamp, lastX: e.clientX, ready: false };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            // Held until it lifted to merge (2026-12-31): the merge drag has the finger now, not the swipe.
            if (mergeDragActive()) {
              drag.current = null;
              setDragging(false);
              if (d.moved) settle(d.from);
              return;
            }
            const dx = e.clientX - d.x;
            const dy = e.clientY - d.y;
            if (d.horizontal === null && Math.abs(dx) + Math.abs(dy) > 8) {
              d.horizontal = Math.abs(dx) > Math.abs(dy) * 1.2;
              if (d.horizontal) {
                (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                setDragging(true);
                if (openId !== null && openId !== entry.id) setOpenCard(null);
              }
            }
            if (!d.horizontal) return;
            d.moved = true;
            d.lastX = e.clientX;
            const raw = d.from + dx;
            // Past the point of no return the card still follows, but more and more slowly.
            const next = raw > REPEAT_AT ? Math.min(PULL_MAX, REPEAT_AT + (raw - REPEAT_AT) * 0.35) : Math.max(-OPEN_AT - 12, raw);
            if (next >= REPEAT_AT && !d.ready) navigator.vibrate?.(8);
            d.ready = next >= REPEAT_AT;
            setOffset(next);
          }}
          onPointerUp={(e) => {
            const d = drag.current;
            drag.current = null;
            setDragging(false);
            if (!d?.moved) return;
            swallowClick.current = true;
            swipeLearned();
            if (d.ready) {
              settle(0);
              repeat.reset();
              repeat.mutate({ date: today, card: front.current });
              return;
            }
            const dx = d.lastX - d.x;
            const speed = Math.abs(dx) / Math.max(1, e.timeStamp - d.at);
            if (speed > FLICK && dx < 0) settle(-OPEN_AT);
            else if (speed > FLICK && dx > 0) settle(0);
            else settle(offset <= -OPEN_MIN ? -OPEN_AT : 0);
          }}
          onPointerCancel={() => {
            const d = drag.current;
            drag.current = null;
            setDragging(false);
            if (d?.moved) settle(offset <= -OPEN_MIN ? -OPEN_AT : 0);
          }}
          onClickCapture={(e) => {
            // The click that ends a swipe is not a tap on the card; and a tap on an open card closes it.
            if (swallowClick.current) {
              swallowClick.current = false;
              e.stopPropagation();
              e.preventDefault();
              return;
            }
            if (offset !== 0) {
              e.stopPropagation();
              e.preventDefault();
              settle(0);
            }
          }}
        >
          {children}
        </div>
      </div>
      {picking && isOpen && (
        <div ref={strip} role="group" aria-label={t.repeat.copyTo} className="drop-down scroll-mb-[calc(var(--composer-h,0px)_+_var(--tabbar-h)_+_env(safe-area-inset-bottom)_+_4.5rem)] flex justify-between gap-1 px-0.5 pt-2.5">
          {days.map((day) => {
            const weekday = new Intl.DateTimeFormat(t.locale, { weekday: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
            return (
              <button
                key={day}
                type="button"
                aria-label={t.repeat.copyToDay(dayLabel(day, today, t))}
                disabled={repeat.isPending}
                onClick={() => {
                  repeat.reset();
                  repeat.mutate({ date: day, card: front.current });
                  settle(0);
                }}
                className="tap raised-sm flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl text-[11px] text-muted disabled:opacity-50"
              >
                <span className="truncate">{weekday}</span>
                <span className={`text-base font-semibold ${day === today ? "text-accent-ink" : day === entry.date ? "text-muted" : "text-ink"}`}>{Number(day.slice(8))}</span>
              </button>
            );
          })}
        </div>
      )}
      {failure && (
        <p role="alert" className="pt-1.5 text-xs text-danger">
          {failure}
        </p>
      )}
    </div>
  );
}

/** Again today as a button, in the entry's sheet: the same as a swipe right, for a keyboard or a screen reader. */
export function AgainButton({ entry, viewDate, today, onDone }: { entry: Entry; viewDate: string; today: string; onDone: () => void }) {
  const t = useT();
  const repeat = useRepeat(entry, viewDate, today);
  return (
    <>
      <button
        type="button"
        disabled={repeat.isPending}
        onClick={() => repeat.mutate({ date: today }, { onSuccess: onDone })}
        className="tap raised-sm inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-ink disabled:opacity-50"
      >
        <Icon name="repeat" size={16} className="text-accent-ink" />
        {viewDate === today ? t.repeat.again : t.repeat.againToday}
      </button>
      {repeat.isError && (
        <p role="alert" className="basis-full text-sm text-danger">
          {actionFailure(repeat.error, t)}
        </p>
      )}
    </>
  );
}
