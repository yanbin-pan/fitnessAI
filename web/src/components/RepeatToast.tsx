import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { ApiError, api } from "../api.ts";
import { dayLabel } from "../format.ts";
import { useT } from "../i18n/index.tsx";
import { Icon } from "../icons/Icon.tsx";
import { storeDay } from "../queries.ts";
import { showRepeated, useRepeated, type Repeated } from "../repeat.ts";
import type { DeleteResult } from "../shared.ts";
import { actionFailure } from "./SwipeEntry.tsx";

/** "Added to today · Undo" for a few seconds after a swipe to repeat, floating above the chat bar and the tab bar. */
export function RepeatToast({ today }: { today: string }) {
  const t = useT();
  const client = useQueryClient();
  const repeated = useRepeated();
  const undo = useMutation({
    mutationFn: async (what: Repeated) => {
      let last: DeleteResult | null = null;
      for (const id of what.ids) {
        try {
          last = await api<DeleteResult>(`/api/entries/${id}`, { method: "DELETE" });
        } catch (error) {
          // Already gone (deleted by hand meanwhile): carry on with the rest.
          if (!(error instanceof ApiError && error.status === 404)) throw error;
        }
      }
      return last;
    },
    onSuccess: (last) => {
      if (last) storeDay(client, last.day);
      showRepeated(null);
    },
  });
  // A failed Undo says so for as long as the toast stays, then the bar is quiet again.
  useEffect(() => {
    if (!undo.isError) return;
    const timer = setTimeout(() => undo.reset(), 5000);
    return () => clearTimeout(timer);
  }, [undo.isError]);
  if (!repeated && !undo.isError) return null;
  return (
    <div
      role="status"
      className="raised drop-down fixed inset-x-6 z-30 mx-auto flex max-w-sm items-center gap-2 rounded-2xl py-2 pl-3.5 pr-2 text-sm"
      style={{ bottom: "calc(var(--composer-h, 0px) + var(--tabbar-h) + env(safe-area-inset-bottom) + 0.75rem)" }}
    >
      {undo.isError ? (
        <span className="text-danger">{actionFailure(undo.error, t)}</span>
      ) : (
        repeated && (
          <>
            <Icon name="check" size={18} className="shrink-0 text-accent-ink" />
            <span className="min-w-0 flex-1 truncate">{repeated.date === today ? t.repeat.addedToday : t.repeat.added(dayLabel(repeated.date, today, t))}</span>
            <button
              type="button"
              disabled={undo.isPending}
              onClick={() => undo.mutate(repeated)}
              className="tap flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 font-semibold text-accent-ink disabled:opacity-50"
            >
              <Icon name="undo" size={16} />
              {t.feed.undo}
            </button>
          </>
        )
      )}
    </div>
  );
}
