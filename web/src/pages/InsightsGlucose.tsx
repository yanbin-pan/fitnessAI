import { useState } from "react";
import { Link } from "react-router";
import { amount, monthName } from "../health/common.tsx";
import { useT } from "../i18n/index.tsx";
import type { Messages } from "../i18n/index.tsx";
import { Icon } from "../icons/Icon.tsx";
import { MGDL_PER_MMOL, fromMmol } from "../shared.ts";
import type { GlucoseInsights, GlucoseReading, GlucoseUnit, MarkerFoodView, ReadingContext } from "../shared.ts";
import { Card } from "./InsightsOverview.tsx";

// The blood sugar card on Insights (2026-12-24 blood glucose ideas): carb partners and walks after meals, an HbA1c
// beside added sugar, and the readings typed in the chat. Shown only while the blood sugar features are on. The person's
// own numbers side by side, never a verdict: a range is drawn only when they set one.

const PARTNER = "#4f9e80";
const WALKED = "#2aa7b0";
const ALONE = "#c3ccd8";
const LINE = "#6b52c8";
const CONTEXT_COLOUR: Record<ReadingContext, string> = {
  fasting: "#3a66c4", before_meal: "#3a66c4", after_meal: "#c27a10", bedtime: "#6b52c8", other: "#7d8aa0",
};

export function unitName(unit: GlucoseUnit, t: Messages): string {
  return t.glucose.units[unit];
}

/** A reading in the person's unit, as text. */
export function readingText(mmol: number, unit: GlucoseUnit, t: Messages): string {
  return fromMmol(mmol, unit).toLocaleString(t.locale, { maximumFractionDigits: 1 });
}

function Dot({ colour }: { colour: string }) {
  return <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: colour }} />;
}

function Meals({ data }: { data: GlucoseInsights }) {
  const t = useT();
  const g = t.glucose;
  const meals = data.meals;
  if (meals.length === 0) return <p className="mt-3 text-sm text-muted">{g.noMeals}</p>;
  const partnered = meals.filter((m) => m.partner === "partner").length;
  const walked = data.walks.reduce((n, d) => n + d.walked, 0);
  const label = g.mealsLabel(partnered, meals.length, meals.filter((m) => m.walked).length);
  const weekday = new Intl.DateTimeFormat(t.locale, { weekday: "narrow", timeZone: "UTC" });
  return (
    <>
      <p className="mt-3 flex items-baseline gap-2">
        <span className="text-[32px] font-bold leading-none tracking-tight text-accent-ink">{partnered}</span>
        <span className="text-sm text-muted">{g.partnered(meals.length)}</span>
      </p>
      <div role="img" aria-label={label} className="mt-3 grid grid-cols-7 gap-2 text-center text-[10px] text-muted">
        {data.walks.map((d) => (
          <div key={d.date} className="flex flex-col gap-1">
            <span aria-hidden="true">{weekday.format(new Date(`${d.date}T00:00:00Z`))}</span>
            {meals.filter((m) => m.date === d.date).map((m, i) => (
              <span
                key={i}
                className="h-3.5 rounded-[4px]"
                style={{ backgroundColor: m.partner === "partner" ? PARTNER : ALONE, boxShadow: m.walked ? `0 0 0 2px ${WALKED}` : undefined }}
              />
            ))}
            {!meals.some((m) => m.date === d.date) && <span className="pressed h-3.5 rounded-[4px]" />}
          </div>
        ))}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
        <span className="flex items-center gap-1.5"><Dot colour={PARTNER} />{g.legendPartner}</span>
        <span className="flex items-center gap-1.5"><Dot colour={ALONE} />{g.legendAlone}</span>
        <span className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ boxShadow: `inset 0 0 0 2px ${WALKED}` }} />{g.legendWalk}</span>
      </div>
      {data.alone_most && <p className="mt-2.5 text-[13px] leading-snug">{g.aloneMost(data.alone_most.name, data.alone_most.times, data.alone_most.of)}</p>}
      <p className="mt-2 flex items-start gap-1.5 text-[13px] leading-snug text-muted"><Icon name="directions_walk" size={16} className="shrink-0" />{g.walks(walked, walked - data.previous.walked, data.previous.meals > 0)}</p>
    </>
  );
}

function Tests({ marker }: { marker: MarkerFoodView }) {
  const t = useT();
  const g = t.glucose;
  const { trend, nutrient } = marker;
  const months = [...new Set([...(nutrient?.months.map((m) => m.month) ?? []), ...trend.points.map((p) => p.taken_on.slice(0, 7))])].sort();
  const width = 320;
  const height = 170;
  const pad = 16;
  const base = height - 20;
  const x = (month: string) => pad + (months.length <= 1 ? (width - 2 * pad) / 2 : (months.indexOf(month) / (months.length - 1)) * (width - 2 * pad));
  const step = months.length <= 1 ? 40 : (width - 2 * pad) / (months.length - 1);
  const bar = Math.max(6, Math.min(18, step * 0.55));
  const maxSugar = Math.max(1, ...(nutrient?.months.map((m) => m.average) ?? [1]));
  const values = [...trend.points.map((p) => p.value), ...(trend.ref_high !== null ? [trend.ref_high] : [])];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || Math.abs(hi) * 0.1 || 1;
  const y = (v: number) => base - 22 - ((v - (lo - span * 0.4)) / (span * 1.8)) * (base - 40);
  const last = trend.points.at(-1);
  const first = trend.points[0];
  const label = trend.points.map((p) => `${monthName(p.taken_on, t)} ${amount(p.value, t)}`).join(", ");
  return (
    <>
      {first && last && first !== last && (
        <p className="mt-3 flex flex-wrap gap-1.5">
          <span className="well-tint tint-violet rounded-full px-2.5 py-1 text-xs font-semibold">
            {trend.name} {amount(first.value, t)} → {amount(last.value, t)}
          </span>
        </p>
      )}
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label={`${trend.name}: ${label}`} className="mt-2">
        {nutrient?.months.map((m) => {
          const h = (m.average / maxSugar) * (base - 70);
          return <rect key={m.month} x={x(m.month) - bar / 2} y={base - h} width={bar} height={h} rx={4} className="fill-carbs" opacity={0.35} />;
        })}
        {trend.ref_high !== null && trend.ref_high > lo - span * 0.4 && (
          <>
            <line x1={0} x2={width} y1={y(trend.ref_high)} y2={y(trend.ref_high)} className="stroke-muted" strokeDasharray="4 4" strokeWidth={1} />
            <text x={2} y={y(trend.ref_high) - 4} fontSize={10} className="fill-muted">{g.labLimit(amount(trend.ref_high, t))}</text>
          </>
        )}
        <polyline points={trend.points.map((p) => `${x(p.taken_on.slice(0, 7))},${y(p.value)}`).join(" ")} fill="none" stroke={LINE} strokeWidth={2.5} strokeLinejoin="round" />
        {trend.points.map((p, i) => (
          <g key={`${p.taken_on}-${i}`}>
            <circle cx={x(p.taken_on.slice(0, 7))} cy={y(p.value)} r={5.5} fill="var(--nm-base)" stroke={LINE} strokeWidth={2.5} />
            <text x={x(p.taken_on.slice(0, 7))} y={y(p.value) - 10} textAnchor="middle" fontSize={11} fontWeight={700} fill={LINE}>{amount(p.value, t)}</text>
          </g>
        ))}
        {months.map((m, i) => (months.length <= 8 || i % 2 === 0) && (
          <text key={m} x={x(m)} y={height - 5} textAnchor="middle" fontSize={10} className="fill-muted">{monthName(m, t).split(" ")[0]}</text>
        ))}
      </svg>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
        <span className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-full border-2" style={{ borderColor: LINE }} />{trend.name}{trend.unit ? `, ${trend.unit}` : ""}</span>
        {nutrient && nutrient.months.length > 0 && (
          <span className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px] bg-carbs opacity-40" />{g.sugarLegend}</span>
        )}
      </div>
      <Link to={`/health/markers/${encodeURIComponent(trend.key)}`} className="mt-2.5 inline-flex min-h-11 items-center gap-1 text-[13px] font-semibold text-accent-ink">
        {g.openRecord}
        <Icon name="chevron_right" size={16} />
      </Link>
    </>
  );
}

function Readings({ data }: { data: GlucoseInsights }) {
  const t = useT();
  const g = t.glucose;
  const { readings, unit, range } = data;
  const width = 320;
  const height = 130;
  const left = 4;
  const right = 30;
  const days = 14;
  const startMs = Date.parse(`${data.period_end}T00:00:00Z`) - (days - 1) * 86_400_000;
  const dayIndex = (r: GlucoseReading) => Math.round((Date.parse(`${r.date}T00:00:00Z`) - startMs) / 86_400_000);
  const vals = readings.map((r) => r.mmol);
  const lo = Math.min(4, ...vals, ...(range ? [range.low] : []));
  const hi = Math.max(10, ...vals, ...(range ? [range.high] : []));
  const y = (mmol: number) => 10 + (1 - (mmol - lo) / (hi - lo)) * (height - 30);
  const x = (i: number) => left + 8 + (i / (days - 1)) * (width - left - right - 16);
  const ticks = unit === "mgdl" ? [90, 140, 180].map((v) => v / MGDL_PER_MMOL) : [5, 7, 9];
  const latest = readings.at(-1);
  const time = new Intl.DateTimeFormat(t.locale, { weekday: "short", hour: "2-digit", minute: "2-digit" });
  const contexts = [...new Set(readings.map((r) => (r.context === "before_meal" ? "fasting" : r.context)))] as ReadingContext[];
  return (
    <>
      {readings.length === 0 ? (
        <p className="mt-3 text-sm text-muted">{g.readingsEmpty}</p>
      ) : (
        <>
          <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label={g.readingsLabel(readings.length)} className="mt-3">
            {range && <rect x={0} y={y(range.high)} width={width - right + 4} height={y(range.low) - y(range.high)} className="fill-tint-within" opacity={0.7} rx={4} />}
            {ticks.filter((v) => v >= lo && v <= hi).map((v) => (
              <g key={v}>
                <line x1={0} x2={width - right + 4} y1={y(v)} y2={y(v)} className="stroke-line" />
                <text x={width - right + 8} y={y(v) + 3} fontSize={10} className="fill-muted">{readingText(v, unit, t)}</text>
              </g>
            ))}
            {readings.map((r) => (
              <circle key={r.id} cx={x(dayIndex(r))} cy={y(r.mmol)} r={4.5} fill={CONTEXT_COLOUR[r.context]} />
            ))}
          </svg>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
            {contexts.map((c) => (
              <span key={c} className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: CONTEXT_COLOUR[c] }} />{g.contextLegend[c]}</span>
            ))}
            <span>{unitName(unit, t)}</span>
          </div>
          {latest && (
            <p className="mt-2 text-[13px]">
              {g.latest(readingText(latest.mmol, unit, t), unitName(unit, t), latest.context === "other" ? "" : g.contexts[latest.context], time.format(new Date(latest.taken_at)))}
            </p>
          )}
        </>
      )}
      <p className="pressed mt-3 rounded-2xl px-3 py-2.5 text-[12.5px] leading-snug text-muted">
        {range ? g.rangeSet(readingText(range.low, unit, t), readingText(range.high, unit, t), unitName(unit, t)) : g.noRange}{" "}
        <Link to="/settings/glucose" className="font-semibold text-accent-ink">{range ? g.changeRange : g.setRange}</Link>
      </p>
    </>
  );
}

type Tab = "meals" | "tests" | "readings";

export function BloodSugar({ data }: { data: GlucoseInsights }) {
  const t = useT();
  const g = t.glucose;
  const tabs: { id: Tab; label: string; dot: string; aside: string }[] = [
    { id: "meals", label: g.tabs.meals, dot: PARTNER, aside: g.last7 },
    ...(data.marker ? [{ id: "tests" as const, label: g.tabs.tests, dot: LINE, aside: g.overTime }] : []),
    { id: "readings", label: g.tabs.readings, dot: "#3a66c4", aside: g.last14 },
  ];
  const [tab, setTab] = useState<Tab>("meals");
  const current = tabs.find((x) => x.id === tab) ?? tabs[0];
  return (
    <Card title={g.title} icon="bloodtype" tint="tint-rose" aside={current.aside}>
      <div role="tablist" aria-label={g.title} className="mt-3 flex gap-1.5">
        {tabs.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={current.id === x.id}
            onClick={() => setTab(x.id)}
            className={`tap flex flex-1 items-center justify-center gap-1.5 rounded-full py-1.5 text-xs ${current.id === x.id ? "pressed font-semibold" : "raised-sm"}`}
          >
            <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full" style={{ backgroundColor: x.dot }} />
            {x.label}
          </button>
        ))}
      </div>
      {current.id === "meals" ? <Meals data={data} /> : current.id === "tests" && data.marker ? <Tests marker={data.marker} /> : <Readings data={data} />}
      <p className="mt-3 text-[11px] leading-snug text-muted">{g.disclaimer}</p>
    </Card>
  );
}
