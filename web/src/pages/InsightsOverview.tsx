import { useState } from "react";
import type { ReactNode } from "react";
import { thousands } from "../format.ts";
import { useT } from "../i18n/index.tsx";
import type { Messages } from "../i18n/index.tsx";
import { Icon } from "../icons/Icon.tsx";
import type { IconName } from "../icons/paths.ts";
import { Link } from "react-router";
import { useInsightsWeather } from "../queries.ts";
import type { InsightSummary, InsightsOverview as Overview, InsightsWeather, OverviewDay, ShapeAxes, TrainingPlan, WeatherKind, WeatherSky } from "../shared.ts";
import { shortDate } from "./InsightsPage.tsx";

// The Insights overview (2026-12-08 insights overview design, canvas "Picks v2" Overview v4): the new report as the hero,
// the half-year grid, the star graph, a Discoveries card (gains quadrant, the day after drinking) and the past reports.
// Green means good; nutrients keep the app's own colours; plants have a leaf tint.

const GOOD = "#4f9e80";
const NEAR = "#e2c46a";
const OFF = "#b5563f";
const EMPTY = "#cdd4de";
const PLANTS = "#7a9a16";

/** The day's colour in a report's 7-day strip and in the grid's score view. */
export function scoreColour(day: OverviewDay | undefined): string {
  if (!day || day.score === null) return EMPTY;
  return day.score >= 4 ? GOOD : day.score >= 2 ? NEAR : OFF;
}

export function Card({ title, icon, tint, aside, children, label }: { title: string; icon: IconName; tint: string; aside?: ReactNode; children: ReactNode; label?: string }) {
  return (
    <section aria-label={label ?? title} className="raised mt-4 rounded-3xl p-4">
      <h2 className="flex items-center gap-2.5 font-semibold">
        <span aria-hidden="true" className={`well-tint ${tint} inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[10px]`}>
          <Icon name={icon} size={17} />
        </span>
        <span className="flex-1">{title}</span>
        {aside && <span className="font-mono text-[11px] font-normal text-muted">{aside}</span>}
      </h2>
      {children}
    </section>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`tap inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-xs ${on ? "pressed font-semibold" : "raised-sm"}`}
    >
      {children}
    </button>
  );
}

// ---- The new report --------------------------------------------------------------------------------------------------

export function ReportHero({ report, days, glowing, onOpen }: { report: InsightSummary; days: OverviewDay[]; glowing: boolean; onOpen: () => void }) {
  const t = useT();
  const o = t.insights.overview;
  const total = report.tally.good + report.tally.watch + report.tally.act;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={`raised tap relative mt-4 block w-full rounded-3xl p-4 text-left ${glowing ? "pet-glow" : ""}`}
    >
      <span className="flex items-center gap-2.5 font-semibold">
        <span aria-hidden="true" className="well-tint tint-custard inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[10px]">
          <Icon name="description" size={17} />
        </span>
        <span className="flex-1">{o.reportReady}</span>
        <span className="font-mono text-[11px] font-normal text-muted">
          {shortDate(report.period_start, t)} – {shortDate(report.period_end, t)}
        </span>
      </span>
      <span className="mt-2.5 block text-[17px] font-bold leading-snug tracking-tight">{report.headline}</span>
      <span className="mt-2.5 flex items-center gap-3">
        <WeekStrip days={days} start={report.period_start} tall />
        {total > 0 && <span className="flex-1 font-mono text-xs text-muted">{o.wins(report.tally.good, total)}</span>}
        <span className="ml-auto flex items-center gap-1 text-[13px] font-semibold text-accent-ink">
          {o.openReport}
          <Icon name="chevron_right" size={16} />
        </span>
      </span>
    </button>
  );
}

/** Seven slim bars, one a day from `start`, coloured by the day's score. */
function WeekStrip({ days, start, tall = false }: { days: OverviewDay[]; start: string; tall?: boolean }) {
  const at = days.findIndex((d) => d.date === start);
  const week = Array.from({ length: 7 }, (_, i) => (at >= 0 ? days[at + i] : undefined));
  return (
    <span aria-hidden="true" className="grid shrink-0 grid-cols-7 gap-[2px]">
      {week.map((day, i) => (
        <span key={i} className={`${tall ? "h-5 w-2" : "h-4 w-[5px]"} rounded-[2px]`} style={{ backgroundColor: scoreColour(day) }} />
      ))}
    </span>
  );
}

// ---- The half-year grid ----------------------------------------------------------------------------------------------

type Metric = "score" | "protein" | "training" | "plants" | "dry";
const METRIC_HUE: Record<Metric, string> = { score: "#087a54", protein: "#4a78d8", training: "#e0631f", plants: PLANTS, dry: "#9a6a10" };

function mix(hex: string, share: number): string {
  const a = parseInt(hex.slice(1), 16);
  const b = 0xd5dce6;
  const c = (shift: number) => Math.round(((a >> shift) & 255) * share + ((b >> shift) & 255) * (1 - share));
  return `rgb(${c(16)},${c(8)},${c(0)})`;
}

/** 0 to 4, GitHub-style; -1 for a day with nothing logged. */
function level(day: OverviewDay, metric: Metric): number {
  if (!day.logged) return -1;
  switch (metric) {
    case "score":
      return Math.min(day.score ?? 0, 4);
    case "protein":
      return day.protein_g === 0 ? 0 : day.protein_g >= 140 ? 4 : day.protein_g >= 110 ? 3 : day.protein_g >= 80 ? 2 : 1;
    case "training":
      return day.training_min === 0 ? 0 : day.training_min < 30 ? 1 : day.training_min < 60 ? 2 : day.training_min < 90 ? 3 : 4;
    case "plants":
      return day.plants === 0 ? 0 : day.plants >= 8 ? 4 : day.plants >= 5 ? 3 : day.plants >= 3 ? 2 : 1;
    case "dry":
      return day.alcohol_units === 0 ? 4 : day.alcohol_units < 2 ? 1 : 0;
  }
}

function dayLine(day: OverviewDay, t: Messages): string {
  const o = t.insights.overview;
  if (!day.logged) return o.nothing;
  const parts = [o.dayLine(thousands(day.kcal, t), day.protein_g), day.training_min > 0 ? o.training(day.training_min) : o.rest];
  if (day.plants > 0) parts.push(o.plants(day.plants));
  if (day.alcohol_units > 0) parts.push(o.units(day.alcohol_units.toLocaleString(t.locale)));
  return parts.join(" · ");
}

export function YearGrid({ overview, today }: { overview: Overview; today: string }) {
  const t = useT();
  const o = t.insights.overview;
  const [metric, setMetric] = useState<Metric>("score");
  const lastLogged = [...overview.days].reverse().find((d) => d.logged);
  const [picked, setPicked] = useState<string | null>(null);
  const selected = overview.days.find((d) => d.date === (picked ?? lastLogged?.date ?? today)) ?? overview.days.at(-1);
  const shades = [0.08, 0.3, 0.52, 0.76, 1].map((share) => mix(METRIC_HUE[metric], share));
  const weeks = Math.ceil(overview.days.length / 7);
  const month = new Intl.DateTimeFormat(t.locale, { month: "short", timeZone: "UTC" });
  const long = new Intl.DateTimeFormat(t.locale, { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });
  const months = Array.from({ length: weeks }, (_, w) => {
    const first = overview.days[w * 7]?.date;
    const before = w > 0 ? overview.days[(w - 1) * 7]?.date : null;
    if (!first) return "";
    const name = month.format(new Date(`${first}T00:00:00Z`));
    return before && month.format(new Date(`${before}T00:00:00Z`)) === name ? "" : name;
  });
  const column = selected ? Math.floor(overview.days.indexOf(selected) / 7) : 0;
  const metrics: Metric[] = ["score", "protein", "training", "plants", "dry"];
  return (
    <Card title={o.halfYear} icon="calendar_month" tint="tint-green" aside={`${months.find(Boolean) ?? ""}–${months.filter(Boolean).at(-1) ?? ""}`}>
      <p className="mt-2 font-mono text-[11px] text-muted">{o.logged(overview.logged_days, overview.streak)}</p>
      <div role="group" aria-label={o.metricsLabel} className="-mx-4 mt-2 flex gap-1.5 overflow-x-auto px-4 pb-2 pt-1 [scrollbar-width:none]">
        {metrics.map((m) => (
          <Chip key={m} on={metric === m} onClick={() => setMetric(m)}>
            <span aria-hidden="true" className="h-2 w-2 rounded-[2px]" style={{ backgroundColor: METRIC_HUE[m] }} />
            {o.metrics[m]}
          </Chip>
        ))}
      </div>
      <div className="mt-1 grid gap-[3px]" style={{ gridTemplateColumns: `14px repeat(${weeks}, minmax(0, 1fr))` }}>
        {months.map((m, w) =>
          m && w < weeks - 1 ? (
            <span key={`m${w}`} aria-hidden="true" className="whitespace-nowrap font-mono text-[10px] leading-3 text-muted" style={{ gridColumn: w + 2, gridRow: 1 }}>
              {m}
            </span>
          ) : null,
        )}
        {[0, 2, 4, 6].map((d) => (
          <span key={`d${d}`} aria-hidden="true" className="self-center font-mono text-[10px] leading-none text-muted" style={{ gridColumn: 1, gridRow: d + 2 }}>
            {o.weekdays[d]}
          </span>
        ))}
        {overview.days.map((day, i) => {
          const lv = level(day, metric);
          const on = day.date === selected?.date;
          return (
            <button
              key={day.date}
              type="button"
              aria-label={`${long.format(new Date(`${day.date}T00:00:00Z`))}: ${dayLine(day, t)}`}
              aria-pressed={on}
              onClick={() => setPicked(day.date)}
              className={`aspect-square w-full rounded-[2.5px] ${on ? "outline-2 outline-offset-1 outline-ink" : ""}`}
              style={{ gridColumn: Math.floor(i / 7) + 2, gridRow: (i % 7) + 2, backgroundColor: lv < 0 ? EMPTY : shades[lv], outlineStyle: on ? "solid" : undefined }}
            />
          );
        })}
      </div>
      {selected && (
        <div className="relative pt-[7px]" role="status">
          <span
            aria-hidden="true"
            className="absolute top-0 h-3 w-3 rotate-45 bg-base"
            style={{ left: `calc(17px + (100% - 17px) * ${((column + 0.5) / weeks).toFixed(4)} - 6px)`, boxShadow: "-2px -2px 4px var(--nm-hi)" }}
          />
          <div className="raised-sm flex items-center gap-2.5 rounded-xl px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold">{long.format(new Date(`${selected.date}T00:00:00Z`))}</p>
              <p className="mt-0.5 font-mono text-[11px] text-muted">{dayLine(selected, t)}</p>
            </div>
            {selected.score !== null && (
              <span className="font-mono text-[15px] font-bold" style={{ color: selected.score >= 4 ? "var(--nm-good)" : selected.score >= 2 ? "var(--nm-watch)" : "var(--nm-act)" }}>
                {selected.score}/5
              </span>
            )}
          </div>
        </div>
      )}
      <p aria-hidden="true" className="mt-2 flex items-center justify-end gap-[3px] text-[10px] text-muted">
        {o.less}
        {shades.map((s) => (
          <span key={s} className="h-[9px] w-[9px] rounded-[2.5px]" style={{ backgroundColor: s }} />
        ))}
        {o.more}
      </p>
    </Card>
  );
}

// ---- The star graph --------------------------------------------------------------------------------------------------

const AXES: { key: keyof ShapeAxes; hue: string; tint: string; ink: string }[] = [
  { key: "kcal", hue: "#55637a", tint: "#dde3eb", ink: "#28323f" },
  { key: "protein", hue: "#4a78d8", tint: "#d6e2f3", ink: "#23498f" },
  { key: "fibre", hue: "#2f9c66", tint: "#d8ecdf", ink: "#1b5e3e" },
  { key: "plants", hue: PLANTS, tint: "#e6eec8", ink: "#4a5e0c" },
  { key: "training", hue: "#e0631f", tint: "#f6d8c6", ink: "#8a3a10" },
  { key: "dry", hue: "#9a6a10", tint: "#efe2c4", ink: "#6b4a0c" },
];
const MAX_SHARE = 1.3;

export function balanceOf(axes: ShapeAxes): number {
  const values = AXES.map((a) => axes[a.key]);
  return Math.round(100 - (values.reduce((t, v) => t + Math.abs(1 - Math.min(v, MAX_SHARE)), 0) / values.length) * 100);
}

export type Archetype = keyof Messages["insights"]["overview"]["archetypes"];
export function archetypeOf(a: ShapeAxes): Archetype {
  const values = AXES.map((x) => a[x.key]);
  if (values.every((v) => v >= 0.85 && v <= 1.2)) return "all_rounder";
  if (a.dry < 0.6) return "party_mode";
  if (a.training < 0.3) return "rest_era";
  if (a.protein >= 0.95 && a.training >= 1) return "gym_rat";
  if (a.plants >= 0.8 && a.fibre >= 0.9) return "plant_whisperer";
  return "work_in_progress";
}

/** One sentence on how this week differs from the comparison: the axes most up and most down. */
function compareLine(week: ShapeAxes, other: ShapeAxes, against: "average" | "best", bestStart: string | null, t: Messages): string {
  const o = t.insights.overview;
  const diffs = AXES.map((a) => ({ name: o.axes[a.key].toLowerCase(), d: Math.min(week[a.key], MAX_SHARE) - Math.min(other[a.key], MAX_SHARE) }));
  if (against === "best") {
    const gap = diffs.reduce((x, y) => (y.d < x.d ? y : x));
    return gap.d > -0.05 || !bestStart ? o.bestIsNow : o.bestGap(gap.name, shortDate(bestStart, t));
  }
  const up = diffs.filter((x) => x.d >= 0.1).sort((x, y) => y.d - x.d).slice(0, 2).map((x) => x.name);
  const down = diffs.filter((x) => x.d <= -0.1).sort((x, y) => x.d - y.d).slice(0, 2).map((x) => x.name);
  const list = (names: string[]) => names.join(` ${o.and} `);
  if (up.length && down.length) return o.upDown(list(up), list(down));
  if (up.length) return o.upOnly(list(up));
  if (down.length) return o.downOnly(list(down));
  return o.same;
}

export function ShapeCard({ shape }: { shape: NonNullable<Overview["shape"]> }) {
  const t = useT();
  const o = t.insights.overview;
  const options = [
    { id: "average" as const, axes: shape.average, label: o.vsAverage, badge: "4w", colour: "#7f8b9e" },
    { id: "best" as const, axes: shape.best, label: o.vsBest, badge: "★", colour: "#c27a10" },
  ].filter((x) => x.axes !== null);
  const [against, setAgainst] = useState<"average" | "best">("average");
  const current = options.find((x) => x.id === against) ?? options[0];
  const cx = 165;
  const cy = 145;
  const R = 84;
  const point = (i: number, v: number, free = false): [number, number] => {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / AXES.length;
    const r = ((free ? v : Math.min(v, MAX_SHARE)) / MAX_SHARE) * R;
    return [cx + Math.cos(angle) * r, cy + Math.sin(angle) * r];
  };
  const poly = (values: number[]) => values.map((v, i) => point(i, v).map((n) => n.toFixed(1)).join(",")).join(" ");
  const week = AXES.map((a) => shape.week[a.key]);
  const archetype = archetypeOf(shape.week);
  const [name, line] = o.archetypes[archetype];
  return (
    <Card title={o.shape} icon="interests" tint="tint-blue" aside={o.last7}>
      <div className="mt-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[19px] font-bold tracking-tight">{name}</p>
          <p className="text-xs text-muted">{line}</p>
        </div>
        <span className="pressed shrink-0 rounded-xl px-2.5 py-1.5 text-center">
          <span className="block font-mono text-xl font-bold text-accent-ink">{balanceOf(shape.week)}</span>
          <span className="text-[10px] text-muted">{o.balance}</span>
        </span>
      </div>
      {options.length > 0 && (
        <div role="group" aria-label={o.compareLabel} className="-mx-4 mt-2 flex gap-1.5 overflow-x-auto px-4 pb-2 pt-1 [scrollbar-width:none]">
          {options.map((x) => (
            <Chip key={x.id} on={current?.id === x.id} onClick={() => setAgainst(x.id)}>
              <span aria-hidden="true" className="inline-flex h-[18px] w-[18px] items-center justify-center rounded-full text-[9px] font-bold text-white" style={{ backgroundColor: x.colour }}>
                {x.badge}
              </span>
              {x.label}
            </Chip>
          ))}
        </div>
      )}
      <div className="relative mx-auto mt-1 h-[290px] w-[330px] max-w-full">
        <svg viewBox="0 0 330 290" className="absolute inset-0 h-full w-full" role="img" aria-label={AXES.map((a, i) => `${o.axes[a.key]} ${Math.round(week[i] * 100)}%`).join(", ")}>
          <defs>
            <radialGradient id="shape-fill" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--nm-good)" stopOpacity="0.05" />
              <stop offset="100%" stopColor="var(--nm-good)" stopOpacity="0.32" />
            </radialGradient>
          </defs>
          {[MAX_SHARE, 1, 0.66, 0.33].map((v) => (
            <polygon key={v} points={poly(AXES.map(() => v))} fill={v === 1 || v === 0.33 ? "var(--nm-base)" : "var(--nm-plinth)"} stroke={v === 1 ? "var(--nm-muted)" : "var(--nm-line)"} strokeWidth={v === 1 ? 1.4 : 1} />
          ))}
          {AXES.map((_, i) => {
            const [x, y] = point(i, MAX_SHARE);
            return <line key={i} x1={cx} y1={cy} x2={x} y2={y} stroke="var(--nm-line)" />;
          })}
          {current?.axes && (
            <polygon points={poly(AXES.map((a) => current.axes![a.key]))} fill="none" stroke={current.colour} strokeWidth="1.8" strokeDasharray="5 4" strokeLinejoin="round" />
          )}
          <polygon points={poly(week)} fill="url(#shape-fill)" stroke="var(--nm-good)" strokeWidth="2.4" strokeLinejoin="round" />
          {AXES.map((a, i) => {
            const [x, y] = point(i, week[i]);
            return <circle key={a.key} cx={x} cy={y} r={week[i] >= 1 ? 5.5 : 4} fill="#fff" stroke={a.hue} strokeWidth="3" />;
          })}
        </svg>
        {AXES.map((a, i) => {
          // Each pill's inner edge sits just outside the outer ring, so it never covers a point.
          const angle = -Math.PI / 2 + (i * 2 * Math.PI) / AXES.length;
          const [x, y] = point(i, MAX_SHARE * ((R + 8) / R), true);
          const label = o.axes[a.key];
          const width = Math.round(label.length * 6.4 + 16);
          const left = Math.cos(angle) > 0.3 ? x : Math.cos(angle) < -0.3 ? x - width : x - width / 2;
          const top = Math.sin(angle) > 0.3 ? y : Math.sin(angle) < -0.3 ? y - 30 : y - 15;
          return (
            <span
              key={a.key}
              aria-hidden="true"
              className="absolute flex h-[30px] flex-col items-center justify-center rounded-[9px] leading-tight"
              style={{ left: Math.min(Math.max(left, 0), 330 - width), top: Math.min(Math.max(top, 0), 260), width, backgroundColor: a.tint, color: a.ink }}
            >
              <span className="text-[11px] font-bold">{label}</span>
              <span className="font-mono text-[10px]">{Math.round(week[i] * 100)}%</span>
            </span>
          );
        })}
      </div>
      {current?.axes && (
        <p className="pressed mt-2 flex items-center gap-2.5 rounded-2xl px-3 py-2.5 text-xs">
          <span aria-hidden="true" className="h-1 w-5 shrink-0 rounded-full" style={{ backgroundColor: current.colour }} />
          {compareLine(shape.week, current.axes, current.id, shape.best_start, t)}
        </p>
      )}
    </Card>
  );
}

// ---- Discoveries -----------------------------------------------------------------------------------------------------

type Quadrant = "building" | "underfuelled" | "fed" | "coasting";
const PROTEIN_LINE = 1.6;

function quadrantOf(protein: number, minutes: number, median: number): Quadrant {
  const heavy = minutes >= median && minutes > 0;
  if (protein >= PROTEIN_LINE) return heavy ? "building" : "fed";
  return heavy ? "underfuelled" : "coasting";
}

const QUADRANT_RGB: Record<Quadrant, string> = { building: "8,122,84", underfuelled: "168,50,31", fed: "91,63,138", coasting: "85,99,122" };

function Gains({ weeks }: { weeks: Overview["gains"] }) {
  const t = useT();
  const g = t.insights.overview.gains;
  const sorted = [...weeks.map((w) => w.minutes)].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const max = Math.max(...sorted, median + 1);
  const proteins = weeks.map((w) => w.protein_g_per_kg);
  const low = Math.min(1.0, Math.min(...proteins) - 0.1);
  const high = Math.max(2.2, Math.max(...proteins) + 0.1);
  // The split sits in the middle whatever the numbers: left of it, lighter weeks than usual; right, heavier.
  const X = (m: number) => 42 + (m <= median ? (median > 0 ? m / median : 0) * 136 : 136 + ((m - median) / Math.max(max - median, 1)) * 136);
  const Y = (p: number) => 188 - ((p - low) / (high - low)) * 150;
  const splitY = Y(PROTEIN_LINE);
  const points = weeks.map((w, i) => {
    const q = quadrantOf(w.protein_g_per_kg, w.minutes, median);
    const alpha = 0.25 + (i / Math.max(weeks.length - 1, 1)) * 0.75;
    return { x: X(w.minutes), y: Y(w.protein_g_per_kg), q, colour: `rgba(${QUADRANT_RGB[q]},${alpha.toFixed(2)})`, last: i === weeks.length - 1 };
  });
  const last = points.at(-1);
  return (
    <div className="mt-3">
      <p className="text-sm font-bold">{g.title}</p>
      {last && <p className="mt-1 text-[13px] leading-snug">{g.now[last.q]}</p>}
      <div className="relative mx-auto mt-2 h-[246px] w-[330px] max-w-full">
        <svg viewBox="0 0 330 246" className="absolute inset-0 h-full w-full" role="img" aria-label={`${g.title} ${last ? g[last.q] : ""}`}>
          <rect x="180" y="8" width="146" height={Math.max(splitY - 10, 0)} rx="10" fill="color-mix(in srgb, #2fa36f 22%, var(--nm-base))" />
          <rect x="180" y={splitY + 2} width="146" height={Math.max(218 - splitY, 0)} rx="10" fill="color-mix(in srgb, #ec6f8e 20%, var(--nm-base))" />
          <rect x="30" y="8" width="146" height={Math.max(splitY - 10, 0)} rx="10" fill="color-mix(in srgb, #8a6ff0 16%, var(--nm-base))" />
          <rect x="30" y={splitY + 2} width="146" height={Math.max(218 - splitY, 0)} rx="10" fill="var(--nm-plinth)" />
          <polyline points={points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")} fill="none" stroke="var(--nm-text)" strokeWidth="1.2" strokeDasharray="3 3" opacity="0.45" />
          {points.map((p, i) => (
            <circle key={i} cx={p.x} cy={p.y} r={p.last ? 8 : 5} fill={p.colour} stroke="#fff" strokeWidth="1.5" />
          ))}
          <text x="26" y={splitY + 3} fontSize="10" fill="var(--nm-muted)" textAnchor="end" fontFamily="ui-monospace, monospace">
            {PROTEIN_LINE.toLocaleString(t.locale)}
          </text>
          <text x="30" y="238" fontSize="10" fill="var(--nm-muted)">
            ↑ {g.protein}
          </text>
          <text x="326" y="238" fontSize="10" fill="var(--nm-muted)" textAnchor="end">
            {g.load} →
          </text>
        </svg>
        <span aria-hidden="true" className="tint-green absolute right-3 top-3.5 text-xs font-extrabold" style={{ color: "var(--tint-ink)" }}>
          {g.building}
        </span>
        <span aria-hidden="true" className="tint-rose absolute right-3 text-xs font-extrabold" style={{ top: 196, color: "var(--tint-ink)" }}>
          {g.underfuelled}
        </span>
        <span aria-hidden="true" className="tint-violet absolute left-[38px] top-3.5 text-xs font-extrabold" style={{ color: "var(--tint-ink)" }}>
          {g.fed}
        </span>
        <span aria-hidden="true" className="absolute left-[38px] text-xs font-extrabold text-muted" style={{ top: 196 }}>
          {g.coasting}
        </span>
        {last && (
          <span aria-hidden="true" className="absolute whitespace-nowrap rounded-full bg-base px-1.5 text-[11px] font-bold" style={{ left: Math.min(Math.max(last.x - 24, 34), 280), top: last.y < 60 ? last.y + 11 : last.y - 25 }}>
            {g.you}
          </span>
        )}
      </div>
    </div>
  );
}

function Drinks({ drinks }: { drinks: NonNullable<Overview["drinks"]> }) {
  const t = useT();
  const d = t.insights.overview.drinks;
  const keys = ["kcal", "sugars_g", "protein_g", "training_min"] as const;
  return (
    <div className="mt-3">
      <p className="text-sm font-bold">{d.title}</p>
      <p className="mt-1 text-xs text-muted">{d.count(drinks.day_afters, drinks.other_days)}</p>
      <ul className="mt-3 flex flex-col gap-2.5">
        {keys.map((key) => {
          const usual = drinks.usual[key];
          const after = drinks.after[key];
          const top = Math.max(usual, after, 1) * 1.25;
          const sx = (v: number) => 8 + (v / top) * 184;
          const change = usual > 0 ? Math.round(((after - usual) / usual) * 100) : 0;
          const worse = key === "protein_g" || key === "training_min" ? change < 0 : change > 0;
          const colour = Math.abs(change) < 5 ? "var(--nm-muted)" : worse ? "var(--nm-act)" : "var(--nm-good)";
          return (
            <li key={key} className="grid grid-cols-[64px_1fr_46px] items-center gap-2 text-xs">
              <span>{d.rows[key]}</span>
              <svg viewBox="0 0 200 14" preserveAspectRatio="none" className="h-3.5 w-full" aria-hidden="true">
                <line x1="0" y1="7" x2="200" y2="7" stroke="var(--nm-line)" strokeWidth="2" strokeLinecap="round" />
                <line x1={Math.min(sx(usual), sx(after))} y1="7" x2={Math.max(sx(usual), sx(after))} y2="7" stroke={colour} strokeWidth="4" strokeLinecap="round" opacity="0.45" />
                <circle cx={sx(usual)} cy="7" r="5" fill="var(--nm-edge)" />
                <circle cx={sx(after)} cy="7" r="5" fill={colour} />
              </svg>
              <span className="text-right font-mono font-semibold" style={{ color: colour }}>
                {change > 0 ? "+" : change < 0 ? "−" : ""}
                {Math.abs(change)}%
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-2.5 flex gap-3 text-[10px] text-muted">
        <span className="flex items-center gap-1">
          <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: "var(--nm-edge)" }} />
          {d.usual}
        </span>
        <span className="flex items-center gap-1">
          <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: "var(--nm-act)" }} />
          {d.after}
        </span>
      </p>
    </div>
  );
}

const MIN_WEATHER_DAYS = 3;
const KIND_HUE: Record<WeatherKind, string> = { sunny: "#c27a10", cloudy: "#7f8b9e", rain: "#3460b8", cold: "#6f9ad8" };
const PLAN_COLOURS: Record<TrainingPlan, [string, string]> = { run: ["#f6d8c6", "#8a3a10"], gym: ["#d6e2f3", "#23498f"], rest: ["#dde3eb", "#55637a"], walk: ["#e6eec8", "#4a5e0c"] };

function Sky({ sky }: { sky: WeatherSky }) {
  const common = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", strokeWidth: 2.2, strokeLinecap: "round" as const, "aria-hidden": true };
  if (sky === "sun") {
    return (
      <svg {...common} stroke="#c27a10">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" />
      </svg>
    );
  }
  if (sky === "cloud") {
    return (
      <svg {...common} stroke="#7f8b9e">
        <path d="M7 18a4 4 0 0 1 .5-8A5.5 5.5 0 0 1 18 11.5 3.5 3.5 0 0 1 17.5 18z" />
      </svg>
    );
  }
  return (
    <svg {...common} stroke={sky === "snow" ? "#6f9ad8" : "#3460b8"}>
      <path d="M7 14a4 4 0 0 1 .5-8A5.5 5.5 0 0 1 18 7.5 3.5 3.5 0 0 1 17.5 14z" />
      <path d={sky === "snow" ? "M9 18h.01M13 18h.01M17 18h.01M11 21h.01M15 21h.01" : "M9 17l-1 3M13 17l-1 3M17 17l-1 3"} />
    </svg>
  );
}

function Weather({ weather, failed }: { weather: InsightsWeather | undefined; failed: boolean }) {
  const t = useT();
  const w = t.insights.overview.weather;
  if (failed && !weather) return <p className="mt-3 text-sm text-muted">{w.unavailable}</p>;
  if (!weather) return <p className="mt-3 text-sm text-muted">{t.common.loading}</p>;
  if (weather.status === "no_place") {
    return (
      <div className="mt-3">
        <p className="text-sm font-bold">{w.setupTitle}</p>
        <p className="mt-1 text-[13px] leading-snug text-muted">{w.setupBody}</p>
        <Link to="/settings/region" className="raised-sm tap mt-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-accent-ink">
          <Icon name="location_on" size={15} />
          {w.setupAction}
        </Link>
      </div>
    );
  }
  if (weather.status === "unavailable") return <p className="mt-3 text-sm text-muted">{w.unavailable}</p>;
  const step = Math.max(5, Math.ceil(Math.max(...weather.buckets.map((b) => b.minutes), 1) / 11 / 5) * 5);
  const title =
    weather.rain_effect === null ? w.titles.none : weather.rain_effect <= -0.25 ? w.titles.rainLess : weather.rain_effect < -0.1 ? w.titles.rainBit : w.titles.rainSame;
  const weekday = new Intl.DateTimeFormat(t.locale, { weekday: "short", timeZone: "UTC" });
  const long = new Intl.DateTimeFormat(t.locale, { weekday: "long", timeZone: "UTC" });
  const best = weather.ahead.find((d) => d.date === weather.best);
  return (
    <div className="mt-3">
      <p className="text-sm font-bold">{title}</p>
      <ul aria-label={w.byWeather} className="mt-2.5 flex flex-col gap-2">
        {weather.buckets.map((b) => {
          const enough = b.days >= MIN_WEATHER_DAYS;
          const filled = enough ? Math.min(11, Math.round(b.minutes / step)) : 0;
          return (
            <li key={b.kind} className="grid grid-cols-[70px_1fr_40px] items-center gap-2 text-xs" aria-label={enough ? w.rowLabel(w.kinds[b.kind], b.minutes, b.days) : `${w.kinds[b.kind]}: ${w.tooFew}`}>
              <span>{w.kinds[b.kind]}</span>
              <span aria-hidden="true" className="flex gap-[3px]">
                {Array.from({ length: 11 }, (_, i) => (
                  <span key={i} className="h-3 w-3 rounded-[3px]" style={{ backgroundColor: i < filled ? KIND_HUE[b.kind] : "var(--nm-line)" }} />
                ))}
              </span>
              <span aria-hidden="true" className="text-right font-mono text-[11px] font-semibold">{enough ? `${b.minutes}′` : "–"}</span>
            </li>
          );
        })}
      </ul>
      <p className="mt-1.5 text-[10px] text-muted">{w.square(step, weather.days)}</p>
      {weather.ahead.length > 0 && (
        <>
          <p className="mt-3 text-[13px] font-semibold">{w.ahead}</p>
          <ul className="mt-2 grid grid-cols-7 gap-[5px]">
            {weather.ahead.map((d) => {
              const [bg, fg] = PLAN_COLOURS[d.plan];
              const date = new Date(`${d.date}T00:00:00Z`);
              return (
                <li
                  key={d.date}
                  aria-label={`${long.format(date)}: ${w.skies[d.sky]}, ${d.tmax} °C, ${w.plans[d.plan]}`}
                  className={`${d.date === weather.best ? "raised-sm" : "pressed"} flex flex-col items-center gap-1 rounded-xl py-2`}
                >
                  <span className="font-mono text-[10px] text-muted">{weekday.format(date)}</span>
                  <Sky sky={d.sky} />
                  <span className="font-mono text-[11px] font-semibold">{d.tmax}°</span>
                  <span className="rounded-full px-1 text-[10px] font-semibold" style={{ backgroundColor: bg, color: fg }}>
                    {w.plans[d.plan]}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2.5 text-xs leading-snug">{best ? w.bestDay(long.format(new Date(`${best.date}T00:00:00Z`)), best.tmax) : w.noBest}</p>
        </>
      )}
      <p className="mt-2 text-[10px] text-muted">
        {weather.place.name} ·{" "}
        <a href="https://open-meteo.com/" target="_blank" rel="noreferrer" className="underline">
          {w.source}
        </a>
      </p>
    </div>
  );
}

const MIN_GAINS_WEEKS = 3;

export function Discoveries({ overview }: { overview: Overview }) {
  const t = useT();
  const o = t.insights.overview;
  const weather = useInsightsWeather();
  const tabs = [
    overview.gains.length >= MIN_GAINS_WEEKS ? { id: "gains" as const, label: o.gains.tab, dot: "#087a54", aside: o.gains.weeks(overview.gains.length) } : null,
    { id: "weather" as const, label: o.weather.tab, dot: "#3460b8", aside: o.weather.window },
    overview.drinks ? { id: "drinks" as const, label: o.drinks.tab, dot: "#9a6a10", aside: o.drinks.window } : null,
  ].filter((x) => x !== null);
  const [tab, setTab] = useState<"gains" | "weather" | "drinks">("gains");
  const current = tabs.find((x) => x.id === tab) ?? tabs[0];
  return (
    <Card title={o.discoveries} icon="lightbulb" tint="tint-violet" aside={current.aside}>
      {tabs.length > 1 && (
        <div role="tablist" aria-label={o.discoveries} className="mt-3 flex gap-1.5">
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
      )}
      {current.id === "gains" ? (
        <Gains weeks={overview.gains} />
      ) : current.id === "weather" ? (
        <Weather weather={weather.data} failed={weather.isError} />
      ) : (
        overview.drinks && <Drinks drinks={overview.drinks} />
      )}
    </Card>
  );
}

// ---- Past reports ----------------------------------------------------------------------------------------------------

export function PastReports({ reports, days, onOpen }: { reports: InsightSummary[]; days: OverviewDay[]; onOpen: (week: string) => void }) {
  const t = useT();
  const o = t.insights.overview;
  if (reports.length === 0) return null;
  return (
    <Card title={o.pastReports} icon="description" tint="tint-slate" aside={o.count(reports.length)}>
      <ul className="mt-2">
        {reports.map((r) => (
          <li key={r.week_start} className="border-t border-line first:border-t-0">
            <button type="button" onClick={() => onOpen(r.week_start)} className="tap flex w-full items-center gap-2.5 py-2.5 text-left">
              <WeekStrip days={days} start={r.period_start} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">
                  {shortDate(r.period_start, t)} – {shortDate(r.period_end, t)}
                </span>
                <span className="block truncate text-xs text-muted">{r.headline}</span>
              </span>
              <Icon name="chevron_right" size={16} />
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
