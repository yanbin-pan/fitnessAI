import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "../api.ts";
import { useT } from "../i18n/index.tsx";
import { Icon } from "../icons/Icon.tsx";
import { storeDay } from "../queries.ts";
import { PORTIONS, portionLabel, scaleExercise, scaleFood } from "../shared.ts";
import type { DeleteResult, Entry, EntryResult, ExerciseItemInput, FoodItemInput, QuickItem } from "../shared.ts";
import { useFrequent } from "./FrequentSheet.tsx";
import { useScrollLock } from "./motion.ts";
import { sportOf } from "./SportBadge.tsx";

// The chat bar's quick logging (2026-11-01 frequent items): a star button that opens the pinned and suggested items in a
// card floating above the bar, and matches offered while typing. A tap logs with no word to the coach, so no tokens.

/** Lowercase, without accents, for matching what is typed against names. */
function fold(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}

/** Items whose name has a word starting with each word typed ("chi ri" finds "Chicken rice bowl"), best first. */
export function matchQuick(items: QuickItem[], typed: string, limit = 6): QuickItem[] {
  const words = fold(typed).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.length === 0 || fold(typed).trim().length < 2) return [];
  return items
    .filter((item) => {
      const nameWords = fold(item.name).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
      return words.every((w) => nameWords.some((n) => n.startsWith(w)));
    })
    .slice(0, limit);
}

/** The part of a name that matches what was typed, in bold: the first word that starts with the first typed word. */
function Highlighted({ name, typed }: { name: string; typed?: string }) {
  const first = typed ? fold(typed).split(/[^\p{L}\p{N}]+/u).find(Boolean) : undefined;
  if (!first) return <>{name}</>;
  const folded = fold(name);
  // Folding can change length (é → e + accent): only highlight when it did not.
  if (folded.length !== name.length) return <>{name}</>;
  const at = folded.split("").findIndex((_, i) => (i === 0 || /[^\p{L}\p{N}]/u.test(folded[i - 1])) && folded.startsWith(first, i));
  if (at < 0) return <>{name}</>;
  return (
    <>
      {name.slice(0, at)}
      <mark className="rounded bg-accent/15 font-semibold text-ink">{name.slice(at, at + first.length)}</mark>
      {name.slice(at + first.length)}
    </>
  );
}

/** A quick item to log, at a portion picked after holding it (1 for a plain tap). */
type QuickTarget = QuickItem & { scale?: number };

/** How long a press must last to open an item's details rather than log it. */
const HOLD_MS = 450;

/**
 * Holding an item opens its details (2026-12-07): a timer from the press, cancelled by a move (a swipe or a scroll) or
 * a release. A right-click or the keyboard's menu key does the same. `held` tells the click that follows not to log.
 */
export function useHold(onHold: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const start = useRef<{ x: number; y: number } | null>(null);
  const held = useRef(false);
  const cancel = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    start.current = null;
  };
  useEffect(() => cancel, []);
  const fire = () => {
    cancel();
    held.current = true;
    navigator.vibrate?.(10);
    onHold();
  };
  return {
    /** True once, for the click a hold ends in. */
    consume: () => {
      const was = held.current;
      held.current = false;
      return was;
    },
    handlers: {
      onPointerDown: (e: React.PointerEvent) => {
        held.current = false;
        start.current = { x: e.clientX, y: e.clientY };
        clearTimeout(timer.current);
        timer.current = setTimeout(fire, HOLD_MS);
      },
      onPointerMove: (e: React.PointerEvent) => {
        if (start.current && Math.abs(e.clientX - start.current.x) + Math.abs(e.clientY - start.current.y) > 8) cancel();
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onPointerLeave: cancel,
      onContextMenu: (e: React.MouseEvent) => {
        e.preventDefault();
        if (!held.current) fire();
      },
    },
  };
}

/** Logs quick items and keeps the last one for an undo. The entry id belongs to the tap, so a retry after a lost reply logs once. */
export function useQuickLog() {
  const client = useQueryClient();
  const ids = useRef(new Map<string, string>());
  const [last, setLast] = useState<{ entry: Entry; name: string } | null>(null);
  const log = useMutation({
    mutationFn: (item: QuickTarget) => {
      const id = ids.current.get(item.ref) ?? crypto.randomUUID();
      ids.current.set(item.ref, id);
      const path = item.ref.startsWith("f:") ? `/api/frequent/${item.ref.slice(2)}/log` : `/api/regulars/${item.ref.slice(2)}/log`;
      const scale = item.scale ?? 1;
      return api<EntryResult>(path, { json: scale === 1 ? { id } : { id, scale } });
    },
    onSuccess: (result, item) => {
      ids.current.delete(item.ref);
      storeDay(client, result.day);
      const scale = item.scale ?? 1;
      setLast({ entry: result.entry, name: scale === 1 ? item.name : `${portionLabel(scale)} × ${item.name}` });
      void client.invalidateQueries({ queryKey: ["frequent"] });
    },
  });
  const undo = useMutation({
    mutationFn: (entry: Entry) => api<DeleteResult>(`/api/entries/${entry.id}`, { method: "DELETE" }),
    onSuccess: (result) => {
      storeDay(client, result.day);
      setLast(null);
      void client.invalidateQueries({ queryKey: ["frequent"] });
    },
  });
  const pin = useMutation({
    mutationFn: (item: QuickItem) => api<unknown>(`/api/regulars/${item.ref.slice(2)}/pin`, { json: { id: crypto.randomUUID() } }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["day"] });
      void client.invalidateQueries({ queryKey: ["frequent"] });
    },
  });
  // Unpins a pinned item, or stops suggesting a regular (a swipe in the quick card).
  const remove = useMutation({
    mutationFn: (item: QuickItem) =>
      item.ref.startsWith("f:")
        ? api<void>(`/api/frequent/${item.ref.slice(2)}`, { method: "DELETE" })
        : api<void>(`/api/regulars/${item.ref.slice(2)}`, { method: "DELETE" }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["day"] });
      void client.invalidateQueries({ queryKey: ["frequent"] });
    },
  });
  // The undo is offered for a few seconds, then the toast goes.
  useEffect(() => {
    if (!last) return;
    const timer = setTimeout(() => setLast(null), 5000);
    return () => clearTimeout(timer);
  }, [last]);
  // A failure is shown for as long, then cleared so the bar is quiet again.
  const failed = log.isError || undo.isError;
  useEffect(() => {
    if (!failed) return;
    const timer = setTimeout(() => {
      log.reset();
      undo.reset();
    }, 5000);
    return () => clearTimeout(timer);
  }, [failed]);
  // Something logged elsewhere (a barcode scan) gets the same toast and Undo.
  const shown = (entry: Entry, name: string) => setLast({ entry, name });
  return { log, undo, pin, remove, last, shown, dismiss: () => setLast(null) };
}

export type QuickLog = ReturnType<typeof useQuickLog>;

function QuickChip({ item, quick, typed, onLogged, onInspect }: { item: QuickItem; quick: QuickLog; typed?: string; onLogged?: () => void; onInspect?: (item: QuickItem) => void }) {
  const t = useT();
  const hold = useHold(() => onInspect?.(item));
  const kcal = `${Math.round(item.kcal)} ${t.units.kcal}`;
  const icon = item.kind === "meal" ? "restaurant" : sportOf(item.activity ?? "other").icon;
  const busy = quick.log.isPending || quick.pin.isPending;
  const logButton = (
    <button
      type="button"
      disabled={busy}
      aria-label={t.quick.log(item.name, kcal) + (item.logged_today ? ` (${t.quick.loggedToday})` : "")}
      {...(onInspect ? hold.handlers : {})}
      onClick={() => {
        if (hold.consume()) return;
        quick.log.reset();
        quick.log.mutate(item, { onSuccess: onLogged });
      }}
      className={`tap no-callout flex max-w-64 items-center gap-1.5 rounded-full py-1.5 pl-2.5 text-sm disabled:opacity-50 ${item.pinned ? "raised-sm pr-3" : "pr-1.5"}`}
    >
      <Icon name={icon} size={16} className={`shrink-0 ${item.pinned ? "text-accent-ink" : "text-muted"}`} />
      <span className={`truncate ${item.pinned ? "" : "text-muted"}`}>
        <Highlighted name={item.name} typed={typed} />
      </span>
      <span className="shrink-0 text-xs text-muted">{Math.round(item.kcal)}</span>
      {item.logged_today && <Icon name="check" size={14} className="shrink-0 text-accent-ink" />}
    </button>
  );
  if (item.pinned) return logButton;
  // A suggestion is dashed and carries a small + that pins it.
  return (
    <span className="flex items-center gap-0.5 rounded-full border-[1.5px] border-dashed border-muted/50 pr-1">
      {logButton}
      <button
        type="button"
        disabled={busy}
        aria-label={t.quick.pin(item.name)}
        onClick={() => quick.pin.mutate(item)}
        className="tap raised-sm flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-accent-ink disabled:opacity-50"
      >
        <Icon name="add" size={14} />
      </button>
    </span>
  );
}

/** The star button beside the camera. It has no dot for what is due (2026-11-02): it was on nearly all the time. */
export function QuickButton({ open, onToggle, disabled }: { open: boolean; onToggle: () => void; disabled?: boolean }) {
  const t = useT();
  return (
    <button
      type="button"
      aria-label={t.quick.open}
      aria-expanded={open}
      disabled={disabled}
      onClick={onToggle}
      className={`tap relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-accent-ink disabled:opacity-40 ${open ? "pressed" : "raised-sm"}`}
    >
      <Icon name="star" size={22} />
    </button>
  );
}

/** How far a row slides to show its remove button, and how far a swipe must go to leave it open. */
const SWIPE_OPEN = 88;
const SWIPE_MIN = 40;
/** A flick faster than this (px per ms) opens or closes the row whatever its distance (2026-11-03 design review). */
const FLICK = 0.11;

/**
 * One item in the quick card: a tap logs it; a swipe to the left shows a button that unpins it (a pinned item) or stops
 * suggesting it (a regular). Vertical drags stay with the list, so it still scrolls.
 */
function SwipeRow({ item, quick, onLogged, onInspect }: { item: QuickItem; quick: QuickLog; onLogged: () => void; onInspect: (item: QuickItem) => void }) {
  const t = useT();
  const hold = useHold(() => onInspect(item));
  const [offset, setOffset] = useState(0);
  const drag = useRef<{ x: number; y: number; from: number; moved: boolean; horizontal: boolean | null; at: number; lastX: number } | null>(null);
  const kcal = `${Math.round(item.kcal)} ${t.units.kcal}`;
  const icon = item.kind === "meal" ? "restaurant" : sportOf(item.activity ?? "other").icon;
  const busy = quick.log.isPending || quick.pin.isPending || quick.remove.isPending;
  const open = offset <= -SWIPE_MIN;
  return (
    // shrink-0: in a list taller than the card, flex would squash each row and clip its icon (2026-11-04).
    <li className="relative shrink-0 overflow-hidden rounded-2xl">
      <button
        type="button"
        tabIndex={open ? 0 : -1}
        disabled={busy}
        onClick={() => quick.remove.mutate(item)}
        className="absolute inset-y-0 right-0 flex items-center gap-1 rounded-2xl bg-danger px-3 text-sm font-semibold text-white"
        // Hidden while the row is closed: its rounded corners otherwise ghosted past the row's edge (2026-11-04).
        style={{ width: SWIPE_OPEN - 6, opacity: offset === 0 ? 0 : 1 }}
      >
        <Icon name={item.pinned ? "delete" : "close"} size={16} />
        {item.pinned ? t.quick.unpin : t.quick.hide}
      </button>
      <div
        className="relative flex touch-pan-y items-center gap-2 bg-base py-1 pr-1.5 transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]"
        style={{ transform: `translateX(${offset}px)`, transitionDuration: drag.current?.moved ? "0ms" : undefined }}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY, from: offset, moved: false, horizontal: null, at: e.timeStamp, lastX: e.clientX };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          if (d.horizontal === null && Math.abs(dx) + Math.abs(dy) > 6) d.horizontal = Math.abs(dx) > Math.abs(dy);
          if (!d.horizontal) return;
          d.moved = true;
          d.lastX = e.clientX;
          setOffset(Math.max(-SWIPE_OPEN, Math.min(0, d.from + dx)));
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          if (!d?.moved) return;
          const dx = d.lastX - d.x;
          const speed = Math.abs(dx) / Math.max(1, e.timeStamp - d.at);
          if (speed > FLICK) setOffset(dx < 0 ? -SWIPE_OPEN : 0);
          else setOffset((o) => (o <= -SWIPE_MIN ? -SWIPE_OPEN : 0));
        }}
        onPointerCancel={() => {
          drag.current = null;
          setOffset((o) => (o <= -SWIPE_MIN ? -SWIPE_OPEN : 0));
        }}
      >
        <button
          type="button"
          disabled={busy}
          aria-label={t.quick.log(item.name, kcal) + (item.logged_today ? ` (${t.quick.loggedToday})` : "")}
          {...hold.handlers}
          onClick={() => {
            const d = drag.current;
            drag.current = null;
            if (hold.consume() || d?.moved) return;
            // A tap on an open row closes it rather than logging.
            if (offset !== 0) {
              setOffset(0);
              return;
            }
            quick.log.reset();
            quick.log.mutate(item, { onSuccess: onLogged });
          }}
          className="tap no-callout flex min-w-0 flex-1 items-center gap-2.5 rounded-xl py-1.5 pl-1.5 pr-2 text-left disabled:opacity-50"
        >
          {item.pinned ? (
            <span className={`well-tint ${item.kind === "meal" ? "tint-amber" : "tint-orange"} flex h-8 w-8 shrink-0 items-center justify-center rounded-xl`}>
              <Icon name={icon} size={17} />
            </span>
          ) : (
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border-[1.5px] border-dashed border-muted/50 text-muted">
              <Icon name={icon} size={17} />
            </span>
          )}
          <span className={`min-w-0 flex-1 truncate text-sm ${item.pinned ? "font-medium" : "text-muted"}`}>{item.name}</span>
          {item.logged_today && <Icon name="check" size={15} className="shrink-0 text-accent-ink" />}
          <span className="shrink-0 text-xs text-muted">{kcal}</span>
        </button>
        {!item.pinned && (
          <button
            type="button"
            disabled={busy}
            aria-label={t.quick.pin(item.name)}
            onClick={() => quick.pin.mutate(item)}
            className="tap well-tint tint-green flex h-8 w-8 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
          >
            <Icon name="add" size={15} />
          </button>
        )}
      </div>
    </li>
  );
}

/** The card above the chat bar: every quick item in a list that scrolls, and ⋯ to manage them. Holding one shows what is in it. */
export function QuickCard({ items, quick, onClose, onManage, onEdit, inspect }: {
  items: QuickItem[];
  quick: QuickLog;
  onClose: () => void;
  onManage: () => void;
  /** Opens a pinned item in the Frequent sheet's editor. */
  onEdit: (id: string) => void;
  /** The item whose details open first (held in the type-ahead row). */
  inspect?: string;
}) {
  const t = useT();
  useScrollLock();
  const [inspecting, setInspecting] = useState(inspect);
  // Fetched on the first hold only: a plain tap needs none of it.
  const frequent = useFrequent(inspecting !== undefined);
  const shown = inspecting ? items.find((i) => i.ref === inspecting) : undefined;
  return (
    <>
      {/* A tap anywhere else closes the card. */}
      <div aria-hidden="true" className="scrim fixed inset-0 z-0 bg-black/15" onClick={onClose} />
      <div className="raised pop-up absolute inset-x-0 bottom-full z-10 mb-2 flex max-h-[60dvh] flex-col rounded-3xl p-2">
        {shown ? (
          <QuickDetails
            item={shown}
            contents={contentsOf(shown, frequent.data)}
            loading={frequent.isPending}
            quick={quick}
            onBack={() => setInspecting(undefined)}
            onLogged={onClose}
            onEdit={onEdit}
          />
        ) : (
          <>
        <div className="flex items-center justify-between pb-1 pl-2.5">
          <span className="text-sm font-semibold">{t.quick.items}</span>
          <button type="button" aria-label={t.quick.manage} onClick={onManage} className="tap raised-sm flex h-8 w-10 items-center justify-center rounded-full text-muted">
            <Icon name="more_horiz" size={20} />
          </button>
        </div>
        {items.length === 0 && <p className="px-2.5 pb-2 text-sm text-muted">{t.quick.empty}</p>}
        <ul aria-label={t.quick.items} className="flex min-h-0 flex-col gap-0.5 overflow-y-auto overscroll-contain">
          {items.map((item) => (
            <SwipeRow key={item.ref} item={item} quick={quick} onLogged={onClose} onInspect={(i) => setInspecting(i.ref)} />
          ))}
        </ul>
        {items.length > 0 && <p className="px-2.5 pt-1 text-[11px] text-muted">{t.quick.swipeHint}</p>}
          </>
        )}
      </div>
    </>
  );
}

interface Contents {
  foods: FoodItemInput[];
  exercises: ExerciseItemInput[];
}

/** What a quick item holds, from the Frequent view: a pinned item by id, a suggestion by its regular's key. */
function contentsOf(item: QuickItem, view: ReturnType<typeof useFrequent>["data"]): Contents | undefined {
  if (!view) return undefined;
  const key = item.ref.slice(2);
  return item.ref.startsWith("f:") ? view.items.find((i) => i.id === key) : view.suggestions.find((r) => r.key === key);
}

const MACROS = [
  ["protein_g", "proteinShort", "bg-protein"],
  ["carbs_g", "carbsShort", "bg-carbs"],
  ["fat_g", "fatShort", "bg-fat"],
  ["fibre_g", "fibreShort", "bg-fibre"],
] as const;

/**
 * An item's details in place of the list (2026-12-07): each food or exercise with its amount and kcal, the totals with
 * macros, a portion to log it at, and a pencil to change the saved item (or + to pin a suggestion).
 */
function QuickDetails({ item, contents, loading, quick, onBack, onLogged, onEdit }: {
  item: QuickItem;
  contents: Contents | undefined;
  loading: boolean;
  quick: QuickLog;
  onBack: () => void;
  onLogged: () => void;
  onEdit: (id: string) => void;
}) {
  const t = useT();
  const [scale, setScale] = useState(1);
  const foods = (contents?.foods ?? []).map((f) => scaleFood(f, scale));
  const exercises = (contents?.exercises ?? []).map((x) => scaleExercise(x, scale));
  // An activity's kcal may come from its MET on the server, so its total is the item's, scaled.
  const kcal = Math.round(foods.length > 0 ? foods.reduce((s, f) => s + f.kcal, 0) : item.kcal * scale);
  const kcalText = `${kcal} ${t.units.kcal}`;
  const grams = (k: (typeof MACROS)[number][0]) => Math.round(foods.reduce((s, f) => s + f[k], 0));
  const icon = item.kind === "meal" ? "restaurant" : sportOf(item.activity ?? "other").icon;
  const busy = quick.log.isPending || quick.pin.isPending;
  const amount = (x: ExerciseItemInput) =>
    [x.duration_min !== null && `${x.duration_min} min`, x.distance_km !== null && `${x.distance_km} km`, x.sets !== null && x.reps !== null && `${x.sets}×${x.reps}`]
      .filter(Boolean)
      .join(" · ");
  return (
    <section aria-label={t.quick.details(item.name)} className="flex min-h-0 flex-col">
      <div className="flex items-center gap-1.5 pb-2">
        <button type="button" aria-label={t.quick.back} onClick={onBack} className="tap flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted">
          <Icon name="chevron_left" size={22} />
        </button>
        <span className={`well-tint ${item.kind === "meal" ? "tint-amber" : "tint-orange"} flex h-8 w-8 shrink-0 items-center justify-center rounded-xl`}>
          <Icon name={icon} size={17} />
        </span>
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{item.name}</h3>
        {item.pinned ? (
          <button
            type="button"
            aria-label={t.quick.editSaved}
            onClick={() => onEdit(item.ref.slice(2))}
            className="tap raised-sm flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted"
          >
            <Icon name="edit" size={16} />
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            aria-label={t.quick.pin(item.name)}
            onClick={() => quick.pin.mutate(item, { onSuccess: onBack })}
            className="tap well-tint tint-green flex h-8 w-8 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
          >
            <Icon name="add" size={15} />
          </button>
        )}
      </div>
      <ul className="pressed flex min-h-0 flex-col gap-2 overflow-y-auto overscroll-contain rounded-2xl px-3 py-2.5 text-sm">
        {!contents && <li className="text-muted">{loading ? t.common.loading : "—"}</li>}
        {foods.map((f, i) => (
          <li key={`f${i}`} className="min-w-0">
            <span className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="shrink-0 text-xs text-muted">{Math.round(f.kcal)} {t.units.kcal}</span>
            </span>
            <span className="flex gap-2 text-[11px] text-muted">
              {(f.quantity || f.grams !== null) && <span className="min-w-0 truncate">{f.quantity || `${f.grams} ${t.units.g}`}</span>}
              <span className="ml-auto shrink-0">
                {MACROS.slice(0, 3).map(([k, short]) => `${t.macros[short]} ${Math.round(f[k])}`).join(" · ")}
              </span>
            </span>
          </li>
        ))}
        {exercises.map((x, i) => (
          <li key={`x${i}`} className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate">{x.name}</span>
            <span className="shrink-0 text-xs text-muted">{[amount(x), x.kcal !== null && `${Math.round(x.kcal)} ${t.units.kcal}`].filter(Boolean).join(" · ")}</span>
          </li>
        ))}
      </ul>
      <p className="flex flex-wrap items-center justify-between gap-2 px-1.5 pt-2.5 text-sm">
        <span className="font-semibold">{kcal > 0 && kcalText}</span>
        {foods.length > 0 && (
          <span className="flex gap-2.5 text-xs text-muted">
            {MACROS.map(([k, short, dot]) => (
              <span key={k} className="flex items-center gap-1">
                <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
                {t.macros[short]} {grams(k)}
              </span>
            ))}
          </span>
        )}
      </p>
      <div role="radiogroup" aria-label={t.quick.portion} className="mt-2.5 flex gap-1 rounded-full p-1 pressed">
        {PORTIONS.map((p) => (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={scale === p}
            onClick={() => setScale(p)}
            className={`tap flex-1 rounded-full py-1 text-xs ${scale === p ? "raised-sm font-semibold text-accent-ink" : "text-muted"}`}
          >
            {portionLabel(p)}×
          </button>
        ))}
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          quick.log.reset();
          quick.log.mutate({ ...item, scale }, { onSuccess: onLogged });
        }}
        className="tap raised mt-2.5 flex items-center justify-center gap-1.5 rounded-full py-2.5 text-sm font-semibold text-accent-ink disabled:opacity-50"
      >
        <Icon name="add" size={18} />
        {t.quick.logPortion(kcal > 0 ? kcalText : undefined)}
      </button>
    </section>
  );
}

/** Matches for what is being typed, in a slim row just above the text box. */
export function TypeAhead({ matches, typed, quick, onLogged, onInspect }: {
  matches: QuickItem[];
  typed: string;
  quick: QuickLog;
  onLogged: () => void;
  onInspect?: (item: QuickItem) => void;
}) {
  const t = useT();
  if (matches.length === 0) return null;
  return (
    <ul aria-label={t.quick.matches} className="flex gap-2 overflow-x-auto px-1 pt-1 pb-2">
      {matches.map((item) => (
        <li key={item.ref} className="shrink-0">
          <QuickChip item={item} quick={quick} typed={typed} onLogged={onLogged} onInspect={onInspect} />
        </li>
      ))}
    </ul>
  );
}

/** "Logged …  Undo" for a few seconds after a tap, floating above the chat bar. */
export function UndoToast({ quick }: { quick: QuickLog }) {
  const t = useT();
  if (!quick.last && !quick.log.isError && !quick.undo.isError) return null;
  return (
    <div role="status" className="raised absolute inset-x-6 bottom-full z-10 mb-2 flex items-center gap-2 rounded-2xl py-2 pl-3.5 pr-2 text-sm">
      {quick.log.isError ? (
        <span className="text-danger">{t.quick.logFailed}</span>
      ) : quick.undo.isError ? (
        <span className="text-danger">{t.quick.undoFailed}</span>
      ) : (
        quick.last && (
          <>
            <Icon name="check" size={18} className="shrink-0 text-accent-ink" />
            <span className="min-w-0 flex-1 truncate">{t.quick.logged(quick.last.name)}</span>
            <button
              type="button"
              disabled={quick.undo.isPending}
              onClick={() => quick.last && quick.undo.mutate(quick.last.entry)}
              className="tap flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 font-semibold text-accent-ink disabled:opacity-50"
            >
              <Icon name="undo" size={16} />
              {t.quick.undo}
            </button>
          </>
        )
      )}
    </div>
  );
}
