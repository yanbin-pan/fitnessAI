import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import { api } from "../api.ts";
import { timeOf } from "../format.ts";
import { useT } from "../i18n/index.tsx";
import { Icon } from "../icons/Icon.tsx";
import { readingText, unitName } from "../pages/InsightsGlucose.tsx";
import { mealGlucose } from "../shared.ts";
import type { DayView, GlucoseReading, MealGlucose } from "../shared.ts";

// Blood sugar in the chat (2026-12-24 blood glucose ideas): a small chip on a carb-heavy meal's card (with a partner or
// alone, walked after), and the readings a reply kept, each with its ×. Only while the blood sugar features are on.

interface FeedGlucose {
  meals: Map<string, MealGlucose>;
  view: DayView["glucose"];
}

const Context = createContext<FeedGlucose | null>(null);

export function GlucoseProvider({ view, children }: { view: DayView; children: ReactNode }) {
  const glucose = view.glucose;
  const meals = new Map<string, MealGlucose>();
  if (glucose?.focus) {
    for (const entry of view.entries) {
      const meal = mealGlucose(entry, view.entries);
      if (meal) meals.set(entry.id, meal);
    }
  }
  return <Context.Provider value={glucose ? { meals, view: glucose } : null}>{children}</Context.Provider>;
}

/** The meal's chip on its card: carbs with a partner or alone, and a walk after it. Nothing for other entries. */
export function MealChip({ entryId }: { entryId: string }) {
  const t = useT();
  const meal = useContext(Context)?.meals.get(entryId);
  if (!meal) return null;
  const g = t.glucose;
  return (
    <span className="mt-1 flex flex-wrap gap-1.5 text-[11px]">
      <span className={`flex items-center gap-1 rounded-full px-2 py-0.5 ${meal.partner === "partner" ? "well-tint tint-green" : "pressed text-muted"}`}>
        <Icon name="nutrition" size={12} />
        {meal.partner === "partner" ? g.chipPartner : g.chipAlone}
      </span>
      {meal.walked && (
        <span className="well-tint tint-teal flex items-center gap-1 rounded-full px-2 py-0.5">
          <Icon name="directions_walk" size={12} />
          {g.chipWalked}
        </span>
      )}
    </span>
  );
}

function ReadingChip({ reading }: { reading: GlucoseReading }) {
  const t = useT();
  const client = useQueryClient();
  const glucose = useContext(Context)?.view;
  const remove = useMutation({
    mutationFn: () => api(`/api/readings/${encodeURIComponent(reading.id)}`, { method: "DELETE" }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["day"] });
      void client.invalidateQueries({ queryKey: ["insights", "glucose"] });
    },
  });
  if (!glucose) return null;
  const g = t.glucose;
  const context = reading.context === "other" ? "" : g.contexts[reading.context];
  return (
    <div className="well-tint tint-rose inline-flex items-center gap-1.5 self-start rounded-full py-0.5 pl-2.5 text-sm">
      <Icon name="bloodtype" size={15} />
      <span className="font-medium">
        {readingText(reading.mmol, glucose.unit, t)} {unitName(glucose.unit, t)}
      </span>
      <span className="text-xs text-muted">{[context, timeOf(reading.taken_at, t)].filter(Boolean).join(" · ")}</span>
      <button
        type="button"
        aria-label={g.remove}
        disabled={remove.isPending}
        onClick={() => remove.mutate()}
        className="tap -my-2 flex h-11 w-9 shrink-0 items-center justify-center rounded-full text-muted disabled:opacity-40"
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

/** The readings kept from the person's message `messageId`, under the reply to it. */
export function ReplyReadings({ messageId }: { messageId: string | null }) {
  const glucose = useContext(Context)?.view;
  const list = messageId ? (glucose?.readings ?? []).filter((r) => r.message_id === messageId) : [];
  if (list.length === 0) return null;
  return (
    <>
      {list.map((r) => (
        <ReadingChip key={r.id} reading={r} />
      ))}
    </>
  );
}
