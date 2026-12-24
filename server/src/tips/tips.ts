import { asc, eq } from "drizzle-orm";
import { tipsSeen } from "../db/schema.ts";
import type { Sql } from "../db/types.ts";
import { ALL_TIP_IDS, isRepeatTip } from "../shared.ts";
import type { AnyTipId, SeenTip, TipVars } from "../shared.ts";

// The companion's tips that have been shown (2026-10-23 pet tips design). The phone picks the tip and its moment; the
// server keeps the list, so a tip never comes back on another phone, and holds the daily limit. A nudge that can come
// again (2026-12-24, the walk after a meal) is kept once a day, as "<id>@<date>".

const REPEAT_SEPARATOR = "@";

/** The row's key: the tip's id, or for a nudge that can come again, its id and the day. */
function rowId(id: AnyTipId, date: string): string {
  return isRepeatTip(id) ? `${id}${REPEAT_SEPARATOR}${date}` : id;
}

/** Every tip shown so far, oldest first. A tip since dropped from the app is left out. */
export function seenTips(sql: Sql): SeenTip[] {
  return sql
    .select()
    .from(tipsSeen)
    .orderBy(asc(tipsSeen.seen_at))
    .all()
    .map((row) => ({ ...row, id: row.id.split(REPEAT_SEPARATOR)[0] }))
    .filter((row) => (ALL_TIP_IDS as readonly string[]).includes(row.id))
    .map((row) => ({ id: row.id as AnyTipId, date: row.date, seen_at: row.seen_at, vars: row.vars as TipVars }));
}

/**
 * Keeps a tip as shown on `date`. Already shown (a nudge: already shown that day): nothing changes, so a repeated request
 * is harmless. Returns false when the day already has `limit` tips.
 */
export function markTipSeen(sql: Sql, tip: { id: AnyTipId; vars: TipVars }, date: string, nowIso: string, limit: number): boolean {
  const id = rowId(tip.id, date);
  if (sql.select({ id: tipsSeen.id }).from(tipsSeen).where(eq(tipsSeen.id, id)).get()) return true;
  if (sql.select({ id: tipsSeen.id }).from(tipsSeen).where(eq(tipsSeen.date, date)).all().length >= limit) return false;
  sql.insert(tipsSeen).values({ id, date, seen_at: nowIso, vars: tip.vars }).run();
  return true;
}
