import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { api } from "../api.ts";
import { useT } from "../i18n/index.tsx";
import { Icon } from "../icons/Icon.tsx";
import { storeDay } from "../queries.ts";
import type { DeleteResult, Entry, EntryResult } from "../shared.ts";
import { SETTLE_MS, useBadgeMerge } from "./BadgeMerge.tsx";
import { SportBadge } from "./SportBadge.tsx";

// Merging the log's cards by hand (2026-12-31): hold a food or sport card until it lifts, drag it onto another card of
// the same day and let go, and the two become one card, e.g. the scanned parts of one dish. It reuses the sport badges'
// drag and their effect D: the held card shrinks to a chip that follows the finger, the card under it rises with a green
// ring, and on release the chip tucks in behind it and the card pops. "Merged · Undo" shows for a few seconds.

/** Where a joining chip tucks in: just behind the card's top right, like a second card. */
const TUCK = { x: 70, y: -14 };

interface CardMergeValue {
  bind: ReturnType<typeof useBadgeMerge>["bind"];
  swallow: () => boolean;
  /** How the card with this id is drawn right now. */
  look: (id: string) => { lifted: boolean; target: boolean; popped: boolean; folding: boolean; holding: boolean };
}

const CardMergeContext = createContext<CardMergeValue | null>(null);

/** The merge drag of one day's cards, if the feed offers one. */
export function useCardMerge(): CardMergeValue | null {
  return useContext(CardMergeContext);
}

/** The chip that follows the finger: the card's icon and name, small enough to see the cards under it. */
function Chip({ entry }: { entry: Entry }) {
  const sport = entry.foods.length === 0 ? entry.exercises[0]?.activity : undefined;
  const name = [...entry.foods, ...entry.exercises].map((item) => item.name).join(" + ");
  return (
    <span className="raised flex max-w-56 items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3 text-sm font-medium">
      {sport ? (
        <SportBadge activity={sport} size={24} labelled={false} />
      ) : (
        <span className="well-tint tint-amber flex h-6 w-6 shrink-0 items-center justify-center rounded-full">
          <Icon name="restaurant" size={14} />
        </span>
      )}
      <span className="truncate">{name}</span>
    </span>
  );
}

/** Lets the day's cards (`entries`, all dated `date`) be merged by dragging one onto another. */
export function CardMergeProvider({ entries, children }: { entries: Entry[]; children: ReactNode }) {
  const t = useT();
  const client = useQueryClient();
  const [popped, setPopped] = useState<string | null>(null);
  const [folding, setFolding] = useState<string | null>(null);
  const [undoable, setUndoable] = useState<string | null>(null);
  const merge = useMutation({
    mutationFn: (ids: string[]) => api<EntryResult>("/api/entries/merge", { method: "POST", json: { ids } }),
    onSuccess: (result) => {
      storeDay(client, result.day);
      setPopped(result.entry.id);
      setUndoable(result.entry.id);
    },
    onError: () => void client.invalidateQueries({ queryKey: ["day"] }),
    onSettled: () => setFolding(null),
  });
  const unmerge = useMutation({
    mutationFn: (id: string) => api<DeleteResult>(`/api/entries/${id}/unmerge`, { method: "POST" }),
    onSuccess: (result) => storeDay(client, result.day),
    onError: () => void client.invalidateQueries({ queryKey: ["day"] }),
    onSettled: () => setUndoable(null),
  });
  const { drag, bind, swallow, ghostAt } = useBadgeMerge(
    (from, into) => {
      setFolding(from);
      setPopped(into);
      setUndoable(null);
      merge.reset();
      unmerge.reset();
      merge.mutate([from, into]);
    },
    { reach: 0, tuck: TUCK, autoscroll: true },
  );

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
  useEffect(() => {
    if (!merge.isError && !unmerge.isError) return;
    const timer = setTimeout(() => {
      merge.reset();
      unmerge.reset();
    }, 5000);
    return () => clearTimeout(timer);
  }, [merge.isError, unmerge.isError]);

  const held = drag ? entries.find((e) => e.id === drag.key) ?? null : null;
  const ghost = drag && held ? ghostAt(drag) : null;
  const value: CardMergeValue = {
    bind: (key, enabled) => bind(key, enabled && !merge.isPending && entries.length > 1),
    swallow,
    look: (id) => ({
      lifted: drag?.key === id,
      target: drag !== null && drag.over === id,
      popped: popped === id,
      folding: folding === id,
      holding: drag !== null && !drag.settling,
    }),
  };
  const failed = merge.isError || unmerge.isError;
  return (
    <CardMergeContext.Provider value={value}>
      {children}
      {ghost && held && drag && (
        <span
          aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-50"
          style={{
            transform: `translate3d(${ghost.x}px, ${ghost.y}px, 0) translate(-50%, -50%) scale(${drag.settling === "join" ? 0.8 : drag.settling === "home" ? 1 : 1.04})`,
            opacity: drag.settling === "join" ? 0 : 1,
            transition: drag.settling ? `transform ${SETTLE_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 90ms ease ${SETTLE_MS - 90}ms` : "none",
            filter: "drop-shadow(0 14px 18px rgb(0 0 0 / 0.22))",
          }}
        >
          <Chip entry={held} />
        </span>
      )}
      {(undoable || failed) && (
        <div
          role="status"
          className="raised drop-down fixed inset-x-6 z-30 mx-auto flex max-w-sm items-center gap-2 rounded-2xl py-2 pl-3.5 pr-2 text-sm"
          style={{ bottom: "calc(var(--composer-h, 0px) + var(--tabbar-h) + env(safe-area-inset-bottom) + 0.75rem)" }}
        >
          {failed ? (
            <span className="text-danger">{merge.isError ? t.activity.mergeFailed : t.activity.undoFailed}</span>
          ) : (
            <>
              <Icon name="check" size={18} className="shrink-0 text-accent-ink" />
              <span className="min-w-0 flex-1 truncate">{t.activity.merged}</span>
              <button
                type="button"
                disabled={unmerge.isPending}
                onClick={() => undoable && unmerge.mutate(undoable)}
                className="tap flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 font-semibold text-accent-ink disabled:opacity-50"
              >
                <Icon name="undo" size={16} />
                {t.feed.undo}
              </button>
            </>
          )}
        </div>
      )}
    </CardMergeContext.Provider>
  );
}
