import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api.ts";
import type { ReactNode } from "react";
import { Link, Navigate, Route, Routes } from "react-router";
import { CompanionBadge, useCompanionStills } from "../companions/CompanionView.tsx";
import { CompanionPicker } from "../components/CompanionPicker.tsx";
import { Toggle, fieldClass, quietButton } from "../components/ui.tsx";
import { HealthDataSettings } from "../health/CoachView.tsx";
import { WithHealth } from "../health/common.tsx";
import { dayAndMonth, thousands } from "../format.ts";
import { LANGUAGE_NAMES, isLanguage, useI18n, useT } from "../i18n/index.tsx";
import type { Messages } from "../i18n/index.tsx";
import { Icon } from "../icons/Icon.tsx";
import type { IconName } from "../icons/paths.ts";
import {
  AnswerLabel, Chips, DietChips, FactList, HabitAnswers, SkinAnswers, Stepper, ToneChoice, TrainingAnswers, useProfileSave,
} from "../onboarding/answers.tsx";
import { BodyFields, GoalFields, bodyFormFrom, bodyPatch, parseNumber, validateBody } from "../onboarding/body.tsx";
import type { BodyErrors, BodyForm } from "../onboarding/body.tsx";
import { effectiveTargets } from "../onboarding/plan.ts";
import { useGlucoseInsights, useHealth, usePlaceSearch, useProfile } from "../queries.ts";
import { COMPANION_NAMES, FOCUSES, GLUCOSE_SETTINGS, GLUCOSE_UNITS, LANGUAGES, READING_MAX_MMOL, READING_MIN_MMOL, defaultGlucoseUnit, fromMmol, toMmol, MAX_MEMORY_LENGTH, MAX_NAME_LENGTH, MEMORY_KINDS, PROFILE_RANGES, isTimeZone } from "../shared.ts";
import type { About, GlucoseUnit, Place, MacroTargets, Memory, MemoryKind, MemoriesView, ProfileInput, ProfileView } from "../shared.ts";
import { THEMES, useTheme } from "../theme.ts";
import { timeZoneGroups } from "../timezones.ts";

// Settings (2026-10-20 onboarding and settings design): a profile card and short groups of rows, each row opening its own
// page. Every page saves a change as it is made, so there is no Save button; a typed number saves when its field is left.

export function SettingsPage() {
  const t = useT();
  const profile = useProfile();
  if (profile.isPending) return <main className="p-6 text-muted">{t.common.loading}</main>;
  // `undefined` after the load settled means it failed: nothing is shown that could save defaults over the profile.
  if (profile.data === undefined) {
    return (
      <main className="mx-auto max-w-xl p-6">
        <p role="alert" className="text-sm text-danger">{t.settings.loadFailed}</p>
        <button type="button" onClick={() => void profile.refetch()} className={`${quietButton} mt-3 text-sm text-accent-ink`}>{t.common.tryAgain}</button>
      </main>
    );
  }
  if (profile.data === null) return <Navigate to="/welcome" replace />;
  const view = profile.data;
  return (
    <Routes>
      <Route index element={<Home view={view} />} />
      <Route path="goals" element={<GoalsPage view={view} />} />
      <Route path="targets" element={<TargetsPage view={view} />} />
      <Route path="training" element={<TrainingPage view={view} />} />
      <Route path="food" element={<FoodPage view={view} />} />
      <Route path="skin" element={<SkinPage view={view} />} />
      <Route path="coach" element={<CoachPage view={view} />} />
      <Route path="memories" element={<MemoriesPage view={view} />} />
      <Route path="glucose" element={<GlucosePage view={view} />} />
      <Route path="region" element={<RegionPage />} />
      <Route path="data" element={<DataPage />} />
      <Route path="*" element={<Navigate to="/settings" replace />} />
    </Routes>
  );
}

const main = "mx-auto max-w-xl px-4 pb-28 pt-[calc(env(safe-area-inset-top)_+_1rem)]";

function goalSummary(view: ProfileView, t: Messages): string {
  const { profile } = view;
  const rate = profile.goal_rate_kg_week.toLocaleString(t.locale);
  const goal = profile.goal === "lose" ? t.prefs.losing(rate) : profile.goal === "gain" ? t.prefs.gaining(rate) : t.prefs.keeping;
  const target = profile.about.target_weight_kg;
  return profile.goal !== "maintain" && target !== null ? `${goal} · ${t.prefs.towards(String(profile.weight_kg), String(target))}` : goal;
}

/** Each area keeps one hue on its icon (2026-10-20), so the list scans by colour as well as by word. */
type Tint = "green" | "teal" | "blue" | "violet" | "rose" | "amber" | "custard" | "slate";

function Row({ to, icon, tint, label, value }: { to: string; icon: IconName; tint: Tint; label: string; value?: string }) {
  return (
    <Link to={to} className="flex min-h-12 items-center gap-3 text-[15px]">
      <span className={`well-tint tint-${tint} flex h-7 w-7 shrink-0 items-center justify-center rounded-lg`}><Icon name={icon} size={16} /></span>
      <span className="shrink-0">{label}</span>
      <span className="ml-auto min-w-0 truncate text-sm text-muted">{value}</span>
      <span className="shrink-0 text-muted"><Icon name="chevron_right" size={18} /></span>
    </Link>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 ml-1 text-xs font-semibold uppercase tracking-wide text-muted">{label}</h2>
      <div className="raised divide-y divide-[var(--nm-lo)]/40 rounded-3xl px-3.5">{children}</div>
    </section>
  );
}

function Home({ view }: { view: ProfileView }) {
  const t = useT();
  const { language } = useI18n();
  const [theme, chooseTheme] = useTheme();
  const stills = useCompanionStills();
  const health = useHealth().data;
  const { profile } = view;
  const about = profile.about;
  const facts = health?.facts.filter((fact) => fact.status === "active") ?? [];
  const diets = facts.filter((fact) => fact.kind === "diet").map((fact) => (fact.code ? t.health.conditionNames[fact.code] : fact.label));
  const healthCount = facts.filter((fact) => fact.kind !== "diet" && fact.kind !== "food").length;
  const training = about.sessions_week !== null ? t.prefs.sessions(about.sessions_week) : about.sports.map((s) => t.onboarding.training.sportNames[s]).join(", ");
  const showSkin = about.focus.includes("skin") || about.skin_goals.length > 0;
  // Blood sugar (2026-12-24): only when it is on, set by hand, or blood results are something they work on.
  const glucose = useGlucoseInsights().data;
  const showGlucose = Boolean(glucose?.focus) || about.glucose !== "auto" || about.focus.includes("bloods");
  return (
    <main className={`${main} flex flex-col gap-5`}>
      <h1 className="text-2xl font-bold tracking-tight">{t.settings.title}</h1>
      <Link to="goals" className="raised flex items-center gap-3.5 rounded-3xl px-4 py-3.5">
        <span className="pressed flex h-14 w-14 shrink-0 items-center justify-center rounded-full">
          {stills?.[profile.companion] ? <img src={stills[profile.companion]} alt="" className="h-12 w-12" /> : <CompanionBadge companion={profile.companion} className="h-9 w-9" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[17px] font-semibold">{profile.name ?? t.prefs.rows.goals}</span>
          <span className="mt-0.5 block truncate text-sm text-muted">{goalSummary(view, t)}</span>
        </span>
        <span className="text-muted"><Icon name="chevron_right" size={18} /></span>
      </Link>
      <Group label={t.prefs.groups.plan}>
        <Row to="goals" icon="mountain_flag" tint="green" label={t.prefs.rows.goals} value={about.focus.map((f) => t.onboarding.focus.names[f]).join(", ")} />
        <Row to="targets" icon="monitoring" tint="teal" label={t.prefs.rows.targets} value={(profile.add_back_pct > 0 ? t.prefs.kcalPlusExercise : t.prefs.kcal)(thousands(effectiveTargets(profile, view.calculated).kcal, t))} />
      </Group>
      <Group label={t.prefs.groups.you}>
        <Row to="/health" icon="ecg_heart" tint="rose" label={t.prefs.rows.health} value={healthCount > 0 ? t.prefs.items(healthCount) : undefined} />
        <Row to="food" icon="restaurant" tint="amber" label={t.prefs.rows.food} value={health?.consented_at ? (diets.join(", ") || t.onboarding.food.everything) : undefined} />
        <Row to="training" icon="fitness_center" tint="blue" label={t.prefs.rows.training} value={training} />
        {showGlucose && <Row to="glucose" icon="bloodtype" tint="rose" label={t.glucose.title} value={about.glucose === "off" ? t.glucose.setting.off : unitLabel(profile.about.glucose_unit ?? defaultGlucoseUnit(profile.language), t)} />}
        {showSkin && <Row to="skin" icon="lightbulb" tint="violet" label={t.prefs.rows.skin} value={about.skin_goals.map((g) => t.onboarding.skin.goalNames[g]).join(", ")} />}
      </Group>
      <Group label={t.prefs.groups.app}>
        <Row to="coach" icon="chat" tint="custard" label={t.prefs.rows.coach} value={`${COMPANION_NAMES[profile.companion]}, ${t.onboarding.coach.tones[profile.coach_tone]}`} />
        <Row to="memories" icon="star" tint="amber" label={t.memories.row} value={profile.memories === "on" ? undefined : t.memories.off} />
        <Row to="region" icon="translate" tint="violet" label={t.prefs.rows.region} value={LANGUAGE_NAMES[language]} />
        <div className="flex min-h-12 items-center gap-3 text-[15px]">
          <span className="well-tint tint-amber flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"><Icon name="sunny" size={16} /></span>
          <span id="appearance">{t.prefs.rows.appearance}</span>
          <div role="radiogroup" aria-labelledby="appearance" className="pressed ml-auto flex gap-0.5 rounded-xl p-1">
            {THEMES.map((value) => (
              <button key={value} type="button" role="radio" aria-checked={theme === value} onClick={() => chooseTheme(value)}
                className={`min-h-8 rounded-lg px-2.5 text-xs ${theme === value ? "well-tint tint-green font-semibold" : "text-muted"}`}>
                {t.settings.themes[value]}
              </button>
            ))}
          </div>
        </div>
        <Row to="data" icon="lock" tint="slate" label={t.prefs.rows.data} />
      </Group>
    </main>
  );
}

/** A page under Settings: the way back, a title, and whether the last change saved. */
function Page({ title, save, children }: { title: string; save?: { isPending: boolean; isSuccess: boolean; isError: boolean }; children: ReactNode }) {
  const t = useT();
  return (
    <main className={`${main} flex flex-col gap-5`}>
      {/* The same header as Health's inner screens (2026-11-03 design review): a round way back and the title beside it. */}
      <header className="flex items-center gap-3">
        <Link to="/settings" aria-label={t.prefs.back} className="tap raised-sm flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl">
          <Icon name="chevron_left" size={22} />
        </Link>
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold">{title}</h1>
        <span role="status" className={`shrink-0 text-sm ${save?.isError ? "text-danger" : "text-accent-ink"}`}>
          {save?.isPending ? t.prefs.saving : save?.isError ? t.settings.failed : save?.isSuccess ? t.prefs.saved : ""}
        </span>
      </header>
      {children}
    </main>
  );
}

function Card({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <section>
      {label && <h2 className="mb-2 ml-1 text-xs font-semibold uppercase tracking-wide text-muted">{label}</h2>}
      <div className="raised rounded-3xl p-4">{children}</div>
    </section>
  );
}

/** Today on the person's own calendar, from the profile's timezone. */
function todayIn(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function GoalsPage({ view }: { view: ProfileView }) {
  const t = useT();
  const save = useProfileSave();
  const { profile } = view;
  const [form, setForm] = useState<BodyForm>(() => bodyFormFrom(profile, []));
  const [errors, setErrors] = useState<BodyErrors>({});
  // A field left with a value that can't be saved is marked, and nothing is sent until it is fixed.
  const commit = (next: BodyForm) => {
    const found = validateBody(next, t);
    setErrors(found);
    if (Object.keys(found).length === 0) save.mutate(bodyPatch(next, profile.about));
  };
  return (
    <Page title={t.prefs.rows.goals} save={save}>
      <Chips label={t.prefs.working} options={FOCUSES} names={t.onboarding.focus.names} value={profile.about.focus}
        onChange={(focus) => save.mutate({ about: { ...profile.about, focus } })} />
      <Card label={t.prefs.weightGoal}>
        <GoalFields form={form} errors={errors} today={todayIn(profile.timezone)} onChange={setForm} onCommit={commit} />
      </Card>
      <Card label={t.prefs.body}>
        <BodyFields form={form} errors={errors} onChange={setForm} onCommit={commit} />
      </Card>
    </Page>
  );
}

const MACROS = [
  { key: "kcal", field: "override_kcal", unit: "kcal" },
  { key: "protein_g", field: "override_protein_g", unit: "g", name: "protein", color: "bg-protein" },
  { key: "carbs_g", field: "override_carbs_g", unit: "g", name: "carbs", color: "bg-carbs" },
  { key: "fat_g", field: "override_fat_g", unit: "g", name: "fat", color: "bg-fat" },
] as const;

/** One target: the calculation, marked Auto, or the person's own number, which Reset takes back to Auto. */
function TargetRow({ label, calculated, own, unit, color, onSave }: { label: string; calculated: number; own: number | null; unit: string; color?: string; onSave: (value: number | null) => void }) {
  const t = useT();
  const [text, setText] = useState(own === null ? "" : String(own));
  const [error, setError] = useState(false);
  function commit() {
    if (text.trim() === "") return own !== null && onSave(null);
    const value = parseNumber(text);
    setError(Number.isNaN(value) || value < 0);
    if (!Number.isNaN(value) && value >= 0 && value !== own) onSave(value);
  }
  return (
    <div className="flex min-h-13 items-center gap-3 text-[15px]">
      {color && <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${color}`} />}
      <label htmlFor={`target-${label}`} className="flex-1">{label}</label>
      <input
        id={`target-${label}`}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        inputMode="decimal"
        placeholder={`${thousands(calculated, t)}`}
        aria-invalid={error || undefined}
        aria-describedby={`target-${label}-unit`}
        className={`${fieldClass} mt-0 w-24 py-1.5 text-right font-semibold placeholder:font-semibold placeholder:text-ink`}
      />
      <span id={`target-${label}-unit`} className="w-9 text-sm text-muted">{unit}</span>
      {own === null ? (
        <span className="pressed w-14 rounded-md py-0.5 text-center text-[11px] font-semibold text-muted">{t.prefs.auto}</span>
      ) : (
        <button type="button" onClick={() => { setText(""); onSave(null); }} className="w-14 text-xs font-medium text-accent-ink">{t.prefs.reset}</button>
      )}
    </div>
  );
}

function TargetsPage({ view }: { view: ProfileView }) {
  const t = useT();
  const save = useProfileSave();
  const { profile, calculated } = view;
  const value = (key: keyof MacroTargets) => calculated[key];
  const addBack = profile.add_back_pct;
  const addBackOptions = [[0, t.prefs.addBackOptions.none], [50, t.prefs.addBackOptions.half], [100, t.prefs.addBackOptions.all]] as const;
  return (
    <Page title={t.prefs.rows.targets} save={save}>
      <Card>
        <p className="text-sm leading-snug text-muted">{t.prefs.targetsNote}</p>
        <div className="mt-2 divide-y divide-[var(--nm-lo)]/40">
          {MACROS.map((macro) => (
            <TargetRow
              key={macro.key}
              label={"name" in macro ? t.macros[macro.name] : t.units.kcal}
              calculated={value(macro.key)}
              own={profile[macro.field]}
              unit={macro.unit === "kcal" ? t.units.kcal : t.units.g}
              color={"color" in macro ? macro.color : undefined}
              onSave={(own) => save.mutate({ [macro.field]: own } as Partial<ProfileInput>)}
            />
          ))}
        </div>
      </Card>
      <Card label={t.prefs.how}>
        <div className="flex flex-col divide-y divide-[var(--nm-lo)]/40">
          <div className="flex min-h-13 items-center justify-between gap-3 text-[15px]">
            {t.prefs.proteinPerKg}
            <Stepper label={t.prefs.proteinPerKg} value={profile.protein_g_per_kg} min={PROFILE_RANGES.protein_g_per_kg[0]} max={PROFILE_RANGES.protein_g_per_kg[1]} step={0.1}
              format={(n) => n.toLocaleString(t.locale)} onChange={(protein_g_per_kg) => save.mutate({ protein_g_per_kg })} />
          </div>
          <div className="flex min-h-13 items-center justify-between gap-3 text-[15px]">
            {t.prefs.fatShare}
            <Stepper label={t.prefs.fatShare} value={profile.fat_pct} min={PROFILE_RANGES.fat_pct[0]} max={PROFILE_RANGES.fat_pct[1]} format={(n) => `${n}%`} onChange={(fat_pct) => save.mutate({ fat_pct })} />
          </div>
          <div className="flex min-h-13 items-center justify-between gap-3 text-[15px]">
            {t.prefs.fibreGoal}
            <Stepper label={t.prefs.fibreGoal} value={profile.fibre_g} min={PROFILE_RANGES.fibre_g[0]} max={PROFILE_RANGES.fibre_g[1]} step={5} format={(n) => `${n} ${t.units.g}`}
              onChange={(fibre_g) => save.mutate({ fibre_g })} />
          </div>
          <div className="py-3">
            <span id="add-back" className="text-[15px]">{t.prefs.addBack}</span>
            <div role="radiogroup" aria-labelledby="add-back" className="pressed mt-2.5 flex gap-1 rounded-xl p-1">
              {addBackOptions.map(([pct, label]) => (
                <button key={pct} type="button" role="radio" aria-checked={addBack === pct} onClick={() => save.mutate({ add_back_pct: pct })}
                  className={`min-h-9 flex-1 rounded-lg text-sm ${addBack === pct ? "well-tint tint-green font-semibold" : "text-muted"}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Card>
    </Page>
  );
}

function TrainingPage({ view }: { view: ProfileView }) {
  const t = useT();
  const save = useProfileSave();
  const { profile } = view;
  const value = { activity_level: profile.activity_level, sports: profile.about.sports, sessions_week: profile.about.sessions_week, experience: profile.about.experience };
  return (
    <Page title={t.prefs.rows.training} save={save}>
      <TrainingAnswers
        value={value}
        onChange={({ activity_level, ...rest }) => save.mutate({ activity_level, about: { ...profile.about, ...rest } })}
      />
    </Page>
  );
}

function FoodPage({ view }: { view: ProfileView }) {
  const t = useT();
  const save = useProfileSave();
  const about = view.profile.about;
  return (
    <Page title={t.prefs.rows.food} save={save}>
      <WithHealth>
        {(health) => (
          <div className="flex flex-col gap-6">
            <DietChips view={health} />
            <FactList label={t.onboarding.food.avoid} placeholder={t.onboarding.food.addFood} view={health} kind="food" />
          </div>
        )}
      </WithHealth>
      <HabitAnswers value={about} onChange={(habits) => save.mutate({ about: { ...about, ...habits } })} />
    </Page>
  );
}

function unitLabel(unit: GlucoseUnit, t: Messages): string {
  return t.glucose.units[unit];
}

/** A range end, typed in the person's unit and kept in mmol/L; blank clears it. */
function RangeField({ id, label, mmol, unit, onSave }: { id: string; label: string; mmol: number | null; unit: GlucoseUnit; onSave: (mmol: number | null) => void }) {
  const t = useT();
  const shown = mmol === null ? "" : fromMmol(mmol, unit).toLocaleString(t.locale);
  const [text, setText] = useState(shown);
  const [error, setError] = useState(false);
  useEffect(() => setText(shown), [shown]);
  function commit() {
    if (text.trim() === "") {
      setError(false);
      if (mmol !== null) onSave(null);
      return;
    }
    const value = toMmol(parseNumber(text), unit);
    const bad = Number.isNaN(value) || value < READING_MIN_MMOL || value > READING_MAX_MMOL;
    setError(bad);
    if (!bad && Math.abs(value - (mmol ?? -1)) > 0.01) onSave(Math.round(value * 100) / 100);
  }
  return (
    <label htmlFor={id} className="flex flex-1 flex-col gap-1 text-sm text-muted">
      {label}
      <input id={id} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} inputMode="decimal" aria-invalid={error || undefined}
        className={`${fieldClass} mt-0 py-1.5 text-right font-semibold text-ink`} />
    </label>
  );
}

/** Settings › Blood sugar (2026-12-24): whether its features show, the unit, and a target range from the care team. */
function GlucosePage({ view }: { view: ProfileView }) {
  const t = useT();
  const g = t.glucose;
  const save = useProfileSave();
  const { profile } = view;
  const about = profile.about;
  const unit = about.glucose_unit ?? defaultGlucoseUnit(profile.language);
  const put = (patch: Partial<About>) => save.mutate({ about: { ...about, ...patch } });
  return (
    <Page title={g.title} save={save}>
      <Card>
        <span id="glucose-setting" className="text-[15px]">{g.settingLabel}</span>
        <div role="radiogroup" aria-labelledby="glucose-setting" className="pressed mt-2.5 flex gap-1 rounded-xl p-1">
          {GLUCOSE_SETTINGS.map((value) => (
            <button key={value} type="button" role="radio" aria-checked={about.glucose === value} onClick={() => put({ glucose: value })}
              className={`min-h-9 flex-1 rounded-lg text-sm ${about.glucose === value ? "well-tint tint-green font-semibold" : "text-muted"}`}>
              {g.setting[value]}
            </button>
          ))}
        </div>
        <p className="mt-2.5 text-xs leading-snug text-muted">{g.settingHint}</p>
      </Card>
      <Card label={g.unitLabel}>
        <div role="radiogroup" aria-label={g.unitLabel} className="pressed flex gap-1 rounded-xl p-1">
          {GLUCOSE_UNITS.map((value) => (
            <button key={value} type="button" role="radio" aria-checked={unit === value} onClick={() => put({ glucose_unit: value })}
              className={`min-h-9 flex-1 rounded-lg text-sm ${unit === value ? "well-tint tint-green font-semibold" : "text-muted"}`}>
              {unitLabel(value, t)}
            </button>
          ))}
        </div>
      </Card>
      <Card label={g.rangeLabel}>
        <p className="text-sm leading-snug text-muted">{g.rangeHint}</p>
        <div className="mt-3 flex items-end gap-3">
          <RangeField id="glucose-low" label={g.low} mmol={about.glucose_low} unit={unit} onSave={(glucose_low) => put({ glucose_low })} />
          <RangeField id="glucose-high" label={g.high} mmol={about.glucose_high} unit={unit} onSave={(glucose_high) => put({ glucose_high })} />
          <span className="pb-2 text-sm text-muted">{unitLabel(unit, t)}</span>
        </div>
        {(about.glucose_low !== null || about.glucose_high !== null) && (
          <button type="button" onClick={() => put({ glucose_low: null, glucose_high: null })} className={`${quietButton} mt-2 text-sm text-accent-ink`}>{g.clearRange}</button>
        )}
      </Card>
    </Page>
  );
}

function SkinPage({ view }: { view: ProfileView }) {
  const t = useT();
  const save = useProfileSave();
  const about: About = view.profile.about;
  return (
    <Page title={t.prefs.rows.skin} save={save}>
      <SkinAnswers value={about} onChange={(skin) => save.mutate({ about: { ...about, ...skin } })} />
    </Page>
  );
}

function CoachPage({ view }: { view: ProfileView }) {
  const t = useT();
  const save = useProfileSave();
  const { profile } = view;
  const lockedUntil = view.companion_locked_until ?? null;
  const [name, setName] = useState(profile.name ?? "");
  return (
    <Page title={t.prefs.rows.coach} save={save}>
      <label className="block text-sm font-medium">
        {t.onboarding.welcome.name}
        <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="given-name" maxLength={MAX_NAME_LENGTH} className={fieldClass}
          onBlur={() => (name.trim() || null) !== profile.name && save.mutate({ name: name.trim() || null, name_prompt: "done" })} />
      </label>
      <Card label={t.settings.companion}>
        <CompanionPicker legend={t.settings.companion} value={profile.companion} locked={lockedUntil !== null}
          onChange={(companion) => save.mutate({ companion, companion_prompt: "done" })} />
        <p className={`mt-3 text-xs ${lockedUntil ? "text-ink" : "text-muted"}`}>
          {lockedUntil ? t.settings.companionLocked(dayAndMonth(lockedUntil, t)) : t.settings.companionOnce}
        </p>
      </Card>
      <div>
        <AnswerLabel>{t.onboarding.coach.tone}</AnswerLabel>
        <ToneChoice value={profile.coach_tone} onChange={(coach_tone) => save.mutate({ coach_tone })} />
      </div>
    </Page>
  );
}

/** A memory being written: its words, its kind and, for a plan, its last day. */
function MemoryEditor({ memory, onSave, onCancel, onDelete }: {
  memory: Memory | null;
  onSave: (input: { kind: MemoryKind; text: string; expires_on: string | null }) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const t = useT();
  const [text, setText] = useState(memory?.text ?? "");
  const [kind, setKind] = useState<MemoryKind>(memory?.kind ?? "preference");
  const [until, setUntil] = useState(memory?.expires_on ?? "");
  return (
    <form className="pressed flex flex-col gap-3 rounded-2xl p-3" onSubmit={(event) => {
      event.preventDefault();
      if (text.trim()) onSave({ kind, text: text.trim(), expires_on: until || null });
    }}>
      <textarea value={text} onChange={(event) => setText(event.target.value)} maxLength={MAX_MEMORY_LENGTH} rows={2} autoFocus
        aria-label={t.memories.add} placeholder={t.memories.placeholder} className={`${fieldClass} mt-0 resize-none`} />
      <div className="flex gap-2">
        <label className="flex-1 text-xs text-muted">
          {t.memories.kind}
          <select value={kind} onChange={(event) => setKind(event.target.value as MemoryKind)} className={`${fieldClass} text-sm`}>
            {MEMORY_KINDS.map((value) => <option key={value} value={value}>{t.memories.kinds[value]}</option>)}
          </select>
        </label>
        <label className="flex-1 text-xs text-muted">
          {t.memories.until}
          <input type="date" value={until} onChange={(event) => setUntil(event.target.value)} className={`${fieldClass} text-sm`} />
        </label>
      </div>
      <div className="flex items-center gap-2">
        {onDelete && <button type="button" onClick={onDelete} className="min-h-11 px-1 text-sm font-medium text-danger">{t.memories.delete}</button>}
        <button type="button" onClick={onCancel} className={`${quietButton} ml-auto text-sm`}>{t.memories.cancel}</button>
        <button type="submit" disabled={!text.trim()} className={`${quietButton} text-sm text-accent-ink`}>{t.memories.save}</button>
      </div>
    </form>
  );
}

/** A memory id as the server takes it: 8 hex digits, made here so a repeated save makes one memory. */
function newMemoryId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** What Zabaione remembers (2026-11-02 memories design): saved silently from chats, listed here to edit, delete or add. */
function MemoriesPage({ view }: { view: ProfileView }) {
  const t = useT();
  const save = useProfileSave();
  const client = useQueryClient();
  const memories = useQuery({ queryKey: ["memories"], queryFn: () => api<MemoriesView>("/api/memories") });
  const refresh = () => void client.invalidateQueries({ queryKey: ["memories"] });
  const put = useMutation({ mutationFn: ({ id, input }: { id: string; input: unknown }) => api<Memory>(`/api/memories/${id}`, { method: "PUT", json: input }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (id: string) => api<void>(`/api/memories/${id}`, { method: "DELETE" }), onSuccess: refresh });
  const forgetAll = useMutation({ mutationFn: () => api<void>("/api/memories", { method: "DELETE" }), onSuccess: refresh });
  const [editing, setEditing] = useState<string | null>(null);
  const enabled = view.profile.memories === "on";
  const list = memories.data?.memories ?? [];
  const status = { isPending: save.isPending || put.isPending || remove.isPending, isSuccess: save.isSuccess || put.isSuccess || remove.isSuccess, isError: save.isError || put.isError || remove.isError };
  return (
    <Page title={t.memories.row} save={status}>
      <p className="-mt-2 ml-1 text-sm leading-snug text-muted">{t.memories.intro}</p>
      <div className="raised flex items-center justify-between gap-3 rounded-3xl py-1 pl-4 pr-2">
        <span className="text-[15px]">{t.memories.switch}</span>
        <Toggle label={t.memories.switch} hideLabel checked={enabled} onChange={(on) => save.mutate({ memories: on ? "on" : "off" })} />
      </div>
      {editing === "new" ? (
        <MemoryEditor memory={null} onCancel={() => setEditing(null)} onSave={(input) => { put.mutate({ id: newMemoryId(), input }); setEditing(null); }} />
      ) : (
        <button type="button" onClick={() => setEditing("new")} className="-mb-2 ml-1 flex min-h-11 items-center gap-1.5 self-start text-[15px] font-medium text-accent-ink">
          <Icon name="add" size={18} />
          {t.memories.add}
        </button>
      )}
      {memories.isSuccess && list.length === 0 && editing !== "new" && <p className="ml-1 text-sm text-muted">{t.memories.empty}</p>}
      {MEMORY_KINDS.map((kind) => {
        const items = list.filter((m) => m.kind === kind);
        if (items.length === 0) return null;
        return (
          <Group key={kind} label={t.memories.kinds[kind]}>
            {items.map((memory) =>
              editing === memory.id ? (
                <div key={memory.id} className="py-3">
                  <MemoryEditor memory={memory} onCancel={() => setEditing(null)}
                    onSave={(input) => { put.mutate({ id: memory.id, input }); setEditing(null); }}
                    onDelete={() => { remove.mutate(memory.id); setEditing(null); }} />
                </div>
              ) : (
                <button key={memory.id} type="button" onClick={() => setEditing(memory.id)} className="flex min-h-12 w-full flex-col justify-center py-2 text-left">
                  <span className="text-[15px] leading-snug">{memory.text}</span>
                  {(memory.expires_on || memory.source === "person") && (
                    <span className="mt-0.5 text-xs text-muted">
                      {[memory.expires_on ? t.memories.untilDate(dayAndMonth(memory.expires_on, t)) : null, memory.source === "person" ? t.memories.byYou : null].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </button>
              ),
            )}
          </Group>
        );
      })}
      {list.length > 0 && (
        <button type="button" onClick={() => window.confirm(t.memories.confirm) && forgetAll.mutate()} className={`${quietButton} self-center text-sm text-danger`}>
          {t.memories.forgetAll}
        </button>
      )}
    </Page>
  );
}

function RegionPage() {
  const t = useT();
  const { language, choose } = useI18n();
  const save = useProfileSave();
  const client = useQueryClient();
  const profile = useProfile().data?.profile;
  const timezone = profile?.timezone ?? "";
  const groups = timeZoneGroups(timezone);
  return (
    <Page title={t.prefs.rows.region} save={save}>
      <Card>
        <div className="flex flex-col gap-4">
          <label className="block text-sm">
            {t.settings.languageField}
            <select value={language} className={fieldClass} onChange={(event) => {
              if (!isLanguage(event.target.value)) return;
              choose(event.target.value);
              save.mutate({ language: event.target.value });
            }}>
              {LANGUAGES.map((value) => <option key={value} value={value}>{LANGUAGE_NAMES[value]}</option>)}
            </select>
          </label>
          <label className="block text-sm">
            {t.settings.timezone}
            {groups ? (
              <select value={timezone} className={fieldClass} onChange={(event) => save.mutate({ timezone: event.target.value })}>
                {!isTimeZone(timezone) && <option value={timezone}>{timezone}</option>}
                {groups.map((group) => (
                  <optgroup key={group.region} label={group.region}>
                    {group.zones.map((zone) => <option key={zone.value} value={zone.value}>{zone.label}</option>)}
                  </optgroup>
                ))}
              </select>
            ) : (
              <input defaultValue={timezone} className={fieldClass} onBlur={(event) => isTimeZone(event.target.value.trim()) && save.mutate({ timezone: event.target.value.trim() })} />
            )}
          </label>
          <CityField place={profile?.place ?? null} onPick={(place) => save.mutate({ place }, { onSuccess: () => void client.invalidateQueries({ queryKey: ["insights", "weather"] }) })} />
        </div>
      </Card>
    </Page>
  );
}

/** A rough place for the weather on Insights: type a town, pick it from Open-Meteo's matches. */
function CityField({ place, onPick }: { place: Place | null; onPick: (place: Place | null) => void }) {
  const t = useT();
  const { language } = useI18n();
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed), 300);
    return () => clearTimeout(timer);
  }, [typed]);
  const search = usePlaceSearch(query, language);
  const places = query.trim().length >= 2 ? (search.data?.places ?? []) : [];
  return (
    <div className="text-sm">
      <label htmlFor="city">{t.settings.city}</label>
      {place && (
        <p className="mt-1.5 flex items-center gap-2">
          <Icon name="location_on" size={16} />
          <span className="flex-1 font-medium">
            {place.name}
            {place.country && <span className="font-normal text-muted"> · {place.country}</span>}
          </span>
          <button type="button" onClick={() => onPick(null)} className="text-xs font-semibold text-accent-ink">
            {t.settings.cityClear}
          </button>
        </p>
      )}
      <input
        id="city"
        type="search"
        value={typed}
        placeholder={place ? t.settings.cityChange : t.settings.cityPlaceholder}
        autoComplete="off"
        className={fieldClass}
        onChange={(event) => setTyped(event.target.value)}
      />
      {search.isError && <p className="mt-1 text-xs text-danger">{t.settings.citySearchFailed}</p>}
      {places.length > 0 && (
        <ul aria-label={t.settings.cityMatches} className="mt-1.5 flex flex-col">
          {places.map((p) => (
            <li key={`${p.latitude},${p.longitude}`}>
              <button
                type="button"
                className="tap flex min-h-10 w-full flex-col justify-center rounded-xl px-2 py-1 text-left"
                onClick={() => {
                  onPick(p);
                  setTyped("");
                  setQuery("");
                }}
              >
                <span className="font-medium">{p.name}</span>
                <span className="w-full truncate text-xs text-muted">{p.country}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {query.trim().length >= 2 && search.isSuccess && places.length === 0 && <p className="mt-1 text-xs text-muted">{t.settings.cityNone}</p>}
      <p className="mt-1.5 text-xs text-muted">{t.settings.cityHint}</p>
    </div>
  );
}

function DataPage() {
  const t = useT();
  const health = useHealth().data;
  return (
    <Page title={t.prefs.rows.data}>
      <Card>
        <p className="text-sm leading-snug text-muted">{t.prefs.dataBody}</p>
        {health?.consented_at ? (
          <a href="/api/records/export" download className="mt-3 flex min-h-11 items-center gap-2 text-[15px] font-medium text-accent-ink">
            <Icon name="download" size={18} />
            {t.prefs.download}
          </a>
        ) : (
          <p className="mt-3 text-sm">{t.prefs.noHealthData}</p>
        )}
      </Card>
      <HealthDataSettings />
    </Page>
  );
}
