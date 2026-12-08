import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { api } from "../api.ts";
import { timeOf } from "../format.ts";
import { useT } from "../i18n/index.tsx";
import type { Messages } from "../i18n/index.tsx";
import { storeDay } from "../queries.ts";
import type { Activity, DayView, DeleteResult, Entry, EntryResult, ExerciseItem } from "../shared.ts";
import { SETTLE_MS, STACK, useBadgeMerge } from "./BadgeMerge.tsx";
import { AlcoholPill, AlcoholWeekPanel, DrinkBadge, DrinkPanel, drinkGroups, drinkName, unitsText } from "./Drinks.tsx";
import { SportBadge, sportName } from "./SportBadge.tsx";
import { quietButton } from "./ui.tsx";

export interface ActivityGroup {
  key: string;
  entry: Entry;
  /** The entry's main sport: the one that burned the most. */
  activity: Activity;
  /** Its other sports, most burned first: an entry merged from several sports keeps one badge (2026-12-08). */
  others: Activity[];
  items: ExerciseItem[];
  kcal: number;
}

/**
 * One badge per entry with exercise, in time order: a gym session's several exercises are one badge (spec §11.1), and
 * so are entries merged into one card, whatever their sports (2026-12-08).
 */
export function activityGroups(view: DayView): ActivityGroup[] {
  const groups: ActivityGroup[] = [];
  for (const entry of view.entries) {
    if (entry.exercises.length === 0) continue;
    const burned = new Map<Activity, number>();
    for (const item of entry.exercises) burned.set(item.activity, (burned.get(item.activity) ?? 0) + item.kcal);
    const [activity, ...others] = [...burned].sort((a, b) => b[1] - a[1]).map(([sport]) => sport);
    const kcal = entry.exercises.reduce((sum, item) => sum + item.kcal, 0);
    groups.push({ key: entry.id, entry, activity, others, items: entry.exercises, kcal });
  }
  return groups;
}

/** "90 min · 788 kcal · MET 7.3", with sets × reps × weight or the distance when known. */
function facts(item: ExerciseItem, t: Messages): string {
  return [
    item.duration_min !== null ? t.activity.minutes(Math.round(item.duration_min)) : null,
    `${Math.round(item.kcal)} ${t.units.kcal}`,
    item.met !== null ? `MET ${item.met}` : null,
    item.sets !== null && item.reps !== null ? `${item.sets} × ${item.reps}${item.weight_kg !== null ? ` × ${item.weight_kg} kg` : ""}` : null,
    item.distance_km !== null ? `${item.distance_km} km` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The day's activity and drinks at a glance, under the nutrients (spec §11.1, 2026-10-08 alcohol design): the badges
 * float on the page, without a card of their own: one per sport, one per kind of drink had on the day, and the week's
 * alcohol units as a pill while the 7 days ending on the day hold any. Each opens its panel under the row. Only there
 * when there is something to show. The day's total burned is in the summary's exercise line.
 */
export function ActivitiesCard({ view, onEdit }: { view: DayView; onEdit: (entry: Entry) => void }) {
  const t = useT();
  const client = useQueryClient();
  const groups = activityGroups(view);
  const drinks = drinkGroups(view);
  // An older server sends no alcohol.
  const week = view.alcohol ?? null;
  const [openKey, setOpenKey] = useState<string | null>(null);
  // The badge just merged into, which pops, and the merge that Undo can still take back.
  const [popped, setPopped] = useState<string | null>(null);
  const [undoable, setUndoable] = useState<string | null>(null);
  // The badge being folded in: hidden while the server merges, so it doesn't jump back before the answer.
  const [folding, setFolding] = useState<string | null>(null);
  // While the server merges, the badge it joined already shows the stack and its new count.
  const [joining, setJoining] = useState<{ into: string; add: number } | null>(null);
  const panelId = useId();

  const merge = useMutation({
    mutationFn: (ids: string[]) => api<EntryResult>("/api/entries/merge", { method: "POST", json: { ids } }),
    onSuccess: (result) => {
      storeDay(client, result.day);
      setOpenKey(null);
      setPopped(result.entry.id);
      setUndoable(result.entry.id);
    },
    onError: () => void client.invalidateQueries({ queryKey: ["day"] }),
    onSettled: () => {
      setFolding(null);
      setJoining(null);
    },
  });
  const unmerge = useMutation({
    mutationFn: (id: string) => api<DeleteResult>(`/api/entries/${id}/unmerge`, { method: "POST" }),
    onSuccess: (result) => storeDay(client, result.day),
    onError: () => void client.invalidateQueries({ queryKey: ["day"] }),
    onSettled: () => setUndoable(null),
  });
  const { drag, bind, swallow, ghostAt } = useBadgeMerge((from, into) => {
    setFolding(from);
    setJoining({ into, add: groups.find((g) => g.key === from)?.items.length ?? 1 });
    setPopped(into);
    merge.reset();
    merge.mutate([from, into]);
  });

  // The pop plays once; Undo stays offered for a few seconds, like a toast.
  useEffect(() => {
    if (!popped) return;
    const timer = setTimeout(() => setPopped(null), 700);
    return () => clearTimeout(timer);
  }, [popped]);
  useEffect(() => {
    if (!undoable) return;
    const timer = setTimeout(() => setUndoable(null), 6000);
    return () => clearTimeout(timer);
  }, [undoable]);

  if (groups.length === 0 && drinks.length === 0 && !week) return null;
  const open = groups.find((g) => g.key === openKey) ?? null;
  const openDrink = drinks.find((d) => `drink:${d.drink ?? "other"}` === openKey) ?? null;
  const weekOpen = openKey === "week" && week !== null;
  const toggle = (key: string) => setOpenKey(openKey === key ? null : key);
  // Only a day with two or more sport badges has anything to merge.
  const mergeable = groups.length > 1 && !merge.isPending;
  const held = drag ? groups.find((g) => g.key === drag.key) ?? null : null;
  const ghost = drag && held ? ghostAt(drag) : null;
  return (
    <section aria-label={t.activity.title} className="mt-4">
      <ul className="flex flex-wrap items-start justify-center gap-x-3 gap-y-2">
        {groups.map((group) => {
          const isOpen = group.key === open?.key;
          const lifted = drag?.key === group.key;
          const target = drag !== null && drag.over === group.key;
          if (folding === group.key) return null;
          const count = group.items.length + (joining?.into === group.key ? joining.add : 0);
          return (
            <li key={group.key}>
              <button
                type="button"
                {...bind(group.key, mergeable)}
                aria-expanded={isOpen}
                aria-controls={isOpen ? panelId : undefined}
                aria-label={`${group.items.map((item) => item.name).join(", ")}, ${Math.round(group.kcal)} ${t.units.kcal}`}
                onClick={() => {
                  if (!swallow()) toggle(group.key);
                }}
                className="flex w-16 select-none flex-col items-center gap-1.5 rounded-2xl py-1 [-webkit-touch-callout:none]"
                style={{ touchAction: drag ? "none" : "manipulation" }}
              >
                <span
                  className={`relative inline-flex rounded-full ${popped === group.key ? "merge-pop" : ""} ${drag && !lifted && !target && !drag.settling ? "merge-sway" : ""}`}
                  style={{
                    opacity: lifted ? 0.3 : 1,
                    transform: target ? "scale(1.18)" : undefined,
                    boxShadow: target ? "0 0 0 3px color-mix(in srgb, var(--nm-accent) 55%, transparent)" : undefined,
                    transition: "transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1), box-shadow 180ms ease, opacity 150ms ease",
                  }}
                >
                  {/* Several exercises in one badge (a merge, or a session logged together): a second disc peeks out behind it,
                      and a small count says how many (2026-12-08, merge effect D). */}
                  {count > 1 && <span aria-hidden="true" className="raised-sm absolute inset-0 rounded-full" style={{ transform: `translate(${STACK.x}px, ${STACK.y}px)` }} />}
                  <span className="relative inline-flex">
                    <SportBadge activity={group.activity} size={44} labelled={false} pressed={isOpen} />
                  </span>
                  {group.others.length > 0 && (
                    <span className="absolute -right-1.5 -bottom-1">
                      <SportBadge activity={group.others[0]} size={22} labelled={false} />
                    </span>
                  )}
                  {count > 1 && (
                    <span
                      aria-hidden="true"
                      className={`absolute -right-2 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold leading-none text-(--nm-on-accent) tabular-nums ${popped === group.key ? "merge-pop" : ""}`}
                    >
                      {count}
                    </span>
                  )}
                </span>
                <span className="text-[0.8125rem] tabular-nums text-muted">{Math.round(group.kcal)} {t.units.kcal}</span>
              </button>
            </li>
          );
        })}
        {groups.length > 0 && (drinks.length > 0 || week) && <li aria-hidden="true" className="mt-2 h-10 w-px bg-(--nm-lo)" />}
        {drinks.map((group) => {
          const key = `drink:${group.drink ?? "other"}`;
          const isOpen = openKey === key;
          return (
            <li key={key}>
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={isOpen ? panelId : undefined}
                aria-label={t.alcohol.badge(drinkName(group.drink, t), group.items.length, unitsText(group.units, t))}
                onClick={() => toggle(key)}
                className="flex w-16 flex-col items-center gap-1.5 rounded-2xl py-1"
              >
                <DrinkBadge drink={group.drink} count={group.items.length} pressed={isOpen} />
                <span className="text-[0.8125rem] tabular-nums text-muted">{t.alcohol.units(unitsText(group.units, t))}</span>
              </button>
            </li>
          );
        })}
        {week && (
          <li className="py-1">
            <AlcoholPill week={week} pressed={weekOpen} onClick={() => toggle("week")} controls={weekOpen ? panelId : undefined} />
          </li>
        )}
      </ul>
      {(undoable || merge.isError || unmerge.isError) && (
        <div className="mt-2 flex justify-center" aria-live="polite">
          {merge.isError || unmerge.isError ? (
            <p role="alert" className="text-xs text-danger">{merge.isError ? t.activity.mergeFailed : t.activity.undoFailed}</p>
          ) : (
            <button
              type="button"
              onClick={() => undoable && unmerge.mutate(undoable)}
              disabled={unmerge.isPending}
              className="pop-up raised-sm flex items-center gap-1.5 rounded-full px-3 py-1 text-xs"
            >
              <span className="text-muted">{t.activity.merged}</span>
              <span className="font-semibold text-accent-ink">{t.feed.undo}</span>
            </button>
          )}
        </div>
      )}
      {ghost && held && drag && (
        <span
          aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-50"
          style={{
            // Joining, it tucks in behind the badge it was dropped on, like a second card (merge effect D).
            transform: `translate3d(${ghost.x}px, ${ghost.y}px, 0) translate(-50%, -50%) scale(${drag.settling === "join" ? 0.86 : drag.settling === "home" ? 1 : 1.12})`,
            opacity: drag.settling === "join" ? 0 : 1,
            transition: drag.settling ? `transform ${SETTLE_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 90ms ease ${SETTLE_MS - 90}ms` : "none",
            zIndex: drag.settling === "join" ? 0 : undefined,
            filter: "drop-shadow(0 14px 18px rgb(0 0 0 / 0.25))",
          }}
        >
          <SportBadge activity={held.activity} size={48} labelled={false} />
        </span>
      )}
      {open && (
        <div id={panelId} role="region" aria-label={t.activity.details(sportName(open.activity, t).label)} className="pressed mt-3 rounded-2xl p-3">
          <p className="text-right text-xs text-muted">{timeOf(open.entry.logged_at, t)}</p>
          {open.items.map((item) => (
            <div key={item.id} className="mt-1">
              <p className="font-medium">{item.name}</p>
              <p className="text-sm">{facts(item, t)}</p>
              {item.assumption && <p className="text-xs italic text-muted">{item.assumption}</p>}
            </div>
          ))}
          <div className="mt-2 flex justify-end">
            <button type="button" onClick={() => onEdit(open.entry)} className={`${quietButton} min-h-11 text-sm text-accent-ink`}>
              {t.common.edit}
            </button>
          </div>
        </div>
      )}
      {openDrink && <DrinkPanel group={openDrink} id={panelId} onEdit={onEdit} />}
      {weekOpen && <AlcoholWeekPanel week={week} id={panelId} />}
    </section>
  );
}
