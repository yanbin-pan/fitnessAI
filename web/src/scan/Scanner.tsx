import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { createPortal } from "react-dom";
import { ApiError, api } from "../api.ts";
import { useScrollLock } from "../components/motion.ts";
import { tapHaptic } from "../haptics.ts";
import { useT } from "../i18n/index.tsx";
import type { Messages } from "../i18n/index.tsx";
import { Icon } from "../icons/Icon.tsx";
import { storeDay } from "../queries.ts";
import { BARCODE, productItem, qualityScore } from "../shared.ts";
import type { Entry, EntryResult, Product, QualityBand } from "../shared.ts";
import { getDecoder } from "./decoder.ts";

// Barcode scanning (2026-12-07 design canvas): a dark viewfinder; a scan opens a sheet with the product and its portions;
// "Scan another" gathers several products into one entry. Logging is computed from the product's label, with no coach.

interface Portion {
  key: string;
  /** The chip's words, which are also what is logged as the quantity. */
  label: string;
  grams: number;
}

interface Picked {
  key: string;
  product: Product;
  grams: number;
  quantity: string;
}

type Phase = "camera" | "typing" | "looking" | "found" | "missing" | "unavailable" | "basket";

const amountOf = (grams: number, product: Product) => `${Math.round(grams)} ${product.unit}`;

/** The portions a product offers: its serving, half and whole pack when known, and 100 g. */
export function portionsOf(product: Product, t: Messages): Portion[] {
  const list: Portion[] = [];
  const { serving_g: serving, pack_g: pack } = product;
  if (serving) list.push({ key: "serving", label: t.scan.serving(amountOf(serving, product)), grams: serving });
  if (pack && pack !== serving) {
    if (!serving || pack / 2 > serving) list.push({ key: "half", label: t.scan.half(amountOf(pack / 2, product)), grams: pack / 2 });
    list.push({ key: "pack", label: t.scan.pack(amountOf(pack, product)), grams: pack });
  }
  if (serving !== 100 && pack !== 100) list.push({ key: "100", label: amountOf(100, product), grams: 100 });
  return list;
}

function defaultPortion(portions: Portion[]): Portion {
  return portions.find((p) => p.key === "serving") ?? portions.find((p) => p.key === "pack" && p.grams <= 500) ?? portions[portions.length - 1];
}

function Macros({ item }: { item: { protein_g: number; carbs_g: number; fat_g: number; fibre_g: number } }) {
  const t = useT();
  const parts = [
    [t.macros.proteinShort, item.protein_g, "bg-protein"],
    [t.macros.carbsShort, item.carbs_g, "bg-carbs"],
    [t.macros.fatShort, item.fat_g, "bg-fat"],
    [t.macros.fibreShort, item.fibre_g, "bg-fibre"],
  ] as const;
  return (
    <span className="flex gap-3 text-sm text-muted">
      {parts.map(([short, grams, dot]) => (
        <span key={short} className="flex items-center gap-1">
          <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden="true" />
          {short} {Math.round(grams)}
        </span>
      ))}
    </span>
  );
}

function SourceChip({ source }: { source: Product["source"] }) {
  const t = useT();
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--nm-line)] px-2 py-0.5 text-[11px] text-muted">
      <Icon name={source === "label" ? "photo_camera" : "barcode_scanner"} size={12} />
      {source === "label" ? t.scan.fromLabel : "Open Food Facts"}
      {source === "off" && <span className="sr-only">{t.scan.credit}</span>}
    </span>
  );
}

const BAND_TINT: Record<QualityBand, string> = { great: "tint-green", good: "tint-teal", fair: "tint-amber", poor: "tint-rose" };
const RISK_DOT = { high: "bg-danger", moderate: "bg-watch", low: "bg-muted" } as const;

/** The food quality score (2026-12-31, Bin picked the ring): it takes the place of the food icon, like the calorie ring
 * on Today; tapping it shows what the number is made of. */
function QualityRing({ quality, open, onToggle }: { quality: Product["quality"]; open: boolean; onToggle: () => void }) {
  const t = useT();
  const q = qualityScore(quality);
  if (!q) return null;
  const r = 23;
  const length = 2 * Math.PI * r;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls="quality-details"
      aria-label={t.scan.quality.label(q.score, t.scan.quality.bands[q.band])}
      onClick={onToggle}
      className={`tap raised-sm ${BAND_TINT[q.band]} relative flex h-14 w-14 shrink-0 items-center justify-center rounded-full`}
    >
      <svg width="56" height="56" viewBox="0 0 56 56" className="absolute inset-0 -rotate-90" aria-hidden="true">
        <circle cx="28" cy="28" r={r} fill="none" stroke="var(--nm-line)" strokeWidth="5" />
        {q.score > 0 && (
          <circle cx="28" cy="28" r={r} fill="none" stroke="var(--tint)" strokeWidth="5" strokeLinecap="round" strokeDasharray={`${(length * q.score) / 100} ${length}`} />
        )}
      </svg>
      <span className="relative text-lg font-bold tabular-nums text-[var(--tint-ink)]">{q.score}</span>
    </button>
  );
}

function QualityDetails({ quality }: { quality: Product["quality"] }) {
  const t = useT();
  const q = qualityScore(quality);
  if (!q || !quality) return null;
  const tq = t.scan.quality;
  const rows: [string, string][] = [[tq.nutrition, `Nutri-Score ${quality.nutriscore!.toUpperCase()}`]];
  if (quality.nova) rows.push([tq.processing, tq.nova[quality.nova - 1]]);
  if (quality.organic) rows.push([tq.organic, "✓"]);
  return (
    <div id="quality-details" className="pressed mt-3 rounded-2xl px-4 py-3 text-sm">
      <dl className="flex flex-col gap-1.5">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt className="text-muted">{k}</dt>
            <dd className="text-right font-medium">{v}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-3">
          <dt className="text-muted">{tq.additives}</dt>
          <dd className="flex flex-wrap justify-end gap-x-2.5 gap-y-1 text-right font-medium">
            {q.flagged.length === 0 ? tq.none : q.flagged.map((f) => (
              <span key={f.code} className="inline-flex items-center gap-1" title={tq.risk[f.risk]}>
                <span className={`h-1.5 w-1.5 rounded-full ${RISK_DOT[f.risk]}`} aria-hidden="true" />
                {f.code.toUpperCase()}
                <span className="sr-only">({tq.risk[f.risk]})</span>
              </span>
            ))}
          </dd>
        </div>
      </dl>
      {q.flagged.some((f) => f.risk === "high") && <p className="mt-2 text-xs text-muted">{tq.capped}</p>}
    </div>
  );
}

export function Scanner({
  date, onClose, onLogged, onSnapLabel, onDescribe,
}: {
  date: string;
  onClose: () => void;
  /** After logging: the entry, a name for the undo toast, and whether to write a note to the coach next. */
  onLogged: (entry: Entry, name: string, note: boolean) => void;
  onSnapLabel: (barcode: string) => void;
  onDescribe: () => void;
}) {
  const t = useT();
  const client = useQueryClient();
  useScrollLock();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [phase, setPhase] = useState<Phase>("camera");
  const [cameraFailed, setCameraFailed] = useState(false);
  const [torch, setTorch] = useState<boolean | null>(null);
  const [typed, setTyped] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const [current, setCurrent] = useState<{ product: Product; portion: string; grams: number } | null>(null);
  const [basket, setBasket] = useState<Picked[]>([]);
  const [qualityOpen, setQualityOpen] = useState(false);
  // The entry id belongs to this scanner's basket, so logging again after a lost reply stores it once.
  const entryId = useRef(crypto.randomUUID());

  // The camera, for as long as the scanner is open; the sheet sits over the live picture.
  useEffect(() => {
    let cancelled = false;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraFailed(true);
      setPhase("typing");
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
      .then((media) => {
        if (cancelled) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream.current = media;
        const element = video.current;
        if (element) {
          element.srcObject = media;
          void element.play().catch(() => {});
        }
        const track = media.getVideoTracks()[0];
        const capabilities = (track?.getCapabilities?.() ?? {}) as { torch?: boolean };
        setTorch(capabilities.torch ? false : null);
      })
      .catch(() => {
        if (cancelled) return;
        setCameraFailed(true);
        setPhase("typing");
      });
    return () => {
      cancelled = true;
      stream.current?.getTracks().forEach((track) => track.stop());
      stream.current = null;
    };
  }, []);

  // Reads frames only while the viewfinder is what's shown.
  useEffect(() => {
    if (phase !== "camera" || cameraFailed) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (stopped) return;
      try {
        const decoder = await getDecoder();
        const element = video.current;
        const found = element && element.readyState >= 2 ? await decoder.read(element) : null;
        if (found && !stopped) {
          tapHaptic();
          void lookUp(found);
          return;
        }
      } catch {
        // A frame that can't be read is skipped; the next one may be fine.
      }
      if (!stopped) timer = setTimeout(() => void tick(), 200);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
    // lookUp only changes state; it needn't restart the loop.
  }, [phase, cameraFailed]);

  async function lookUp(barcode: string) {
    setCode(barcode);
    setTyped("");
    setPhase("looking");
    try {
      const product = await api<Product>(`/api/products/${barcode}`);
      const portion = defaultPortion(portionsOf(product, t));
      setCurrent({ product, portion: portion.key, grams: portion.grams });
      setQualityOpen(false);
      setPhase("found");
    } catch (error) {
      setPhase(error instanceof ApiError && error.status === 404 ? "missing" : "unavailable");
    }
  }

  function toggleTorch() {
    const track = stream.current?.getVideoTracks()[0];
    if (!track || torch === null) return;
    const on = !torch;
    void track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }).then(() => setTorch(on), () => setTorch(null));
  }

  const portions = useMemo(() => (current ? portionsOf(current.product, t) : []), [current?.product, t]);
  const currentPick = (): Picked | null => {
    if (!current) return null;
    const portion = portions.find((p) => p.key === current.portion);
    const quantity = portion?.label ?? amountOf(current.grams, current.product);
    return { key: crypto.randomUUID(), product: current.product, grams: current.grams, quantity };
  };
  const preview = current ? productItem(current.product, current.grams, "") : null;
  const score = current ? qualityScore(current.product.quality) : null;
  const all = [...basket, ...(current && phase === "found" ? [currentPick()!] : [])];
  const items = all.map((p) => productItem(p.product, p.grams, p.quantity));
  const total = {
    kcal: items.reduce((s, i) => s + i.kcal, 0),
    protein_g: items.reduce((s, i) => s + i.protein_g, 0),
    carbs_g: items.reduce((s, i) => s + i.carbs_g, 0),
    fat_g: items.reduce((s, i) => s + i.fat_g, 0),
    fibre_g: items.reduce((s, i) => s + i.fibre_g, 0),
  };

  const log = useMutation({
    mutationFn: (picked: Picked[]) =>
      api<EntryResult>("/api/products/log", {
        json: { id: entryId.current, date, items: picked.map((p) => ({ barcode: p.product.barcode, grams: Math.round(p.grams * 10) / 10, quantity: p.quantity })) },
      }),
  });

  function scanAnother() {
    const pick = currentPick();
    if (pick) setBasket((list) => [...list, pick]);
    setCurrent(null);
    setPhase(cameraFailed ? "typing" : "camera");
  }

  function finish(note: boolean) {
    if (all.length === 0) return;
    log.mutate(all, {
      onSuccess: (result) => {
        storeDay(client, result.day);
        onLogged(result.entry, all.length === 1 ? all[0].product.name : t.scan.items(all.length), note);
      },
    });
  }

  function submitTyped(event: FormEvent) {
    event.preventDefault();
    const digits = typed.replace(/\s/g, "");
    if (BARCODE.test(digits)) void lookUp(digits);
  }

  const sheetOpen = phase === "found" || phase === "missing" || phase === "unavailable" || phase === "basket";
  const glass = "bg-black/45 text-white backdrop-blur-md";

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={t.scan.open} className="fixed inset-0 z-50 overflow-hidden bg-[#141414]">
      <video ref={video} muted playsInline aria-hidden="true" className="absolute inset-0 h-full w-full object-cover" />
      {sheetOpen && <div className="absolute inset-0 bg-black/45" aria-hidden="true" />}

      {/* The window the barcode goes in: everything around it dimmed. */}
      {(phase === "camera" || phase === "looking") && !cameraFailed && (
        <div aria-hidden="true" className="absolute left-1/2 top-[44%] h-36 w-[min(78vw,320px)] -translate-x-1/2 -translate-y-1/2 rounded-[20px] shadow-[0_0_0_200vmax_rgba(0,0,0,0.42)]">
          <span className="absolute -left-0.5 -top-0.5 h-8 w-8 rounded-tl-[20px] border-l-4 border-t-4 border-[#34d399]" />
          <span className="absolute -right-0.5 -top-0.5 h-8 w-8 rounded-tr-[20px] border-r-4 border-t-4 border-[#34d399]" />
          <span className="absolute -bottom-0.5 -left-0.5 h-8 w-8 rounded-bl-[20px] border-b-4 border-l-4 border-[#34d399]" />
          <span className="absolute -bottom-0.5 -right-0.5 h-8 w-8 rounded-br-[20px] border-b-4 border-r-4 border-[#34d399]" />
          <span className={`absolute inset-x-5 top-1/2 h-0.5 bg-[#34d399] shadow-[0_0_12px_#34d399] ${phase === "looking" ? "animate-pulse" : ""}`} />
        </div>
      )}

      <div className="absolute inset-x-4 top-[calc(env(safe-area-inset-top)_+_1rem)] flex items-center justify-between gap-3">
        <button type="button" aria-label={t.scan.close} onClick={onClose} className={`tap flex h-11 w-11 items-center justify-center rounded-full ${glass}`}>
          <Icon name="close" size={20} />
        </button>
        {(phase === "camera" || phase === "looking") && !cameraFailed && (
          <p role="status" className={`rounded-full px-3.5 py-2 text-sm ${glass}`}>
            {phase === "looking" ? t.scan.looking : t.scan.hint}
          </p>
        )}
        {torch !== null && !sheetOpen ? (
          <button type="button" aria-label={t.scan.torch} aria-pressed={torch} onClick={toggleTorch} className={`tap flex h-11 w-11 items-center justify-center rounded-full ${torch ? "bg-white text-black" : glass}`}>
            <Icon name="flashlight_on" size={20} />
          </button>
        ) : (
          <span className="w-11" />
        )}
      </div>

      {/* Below the window: type the number, and the products gathered so far. */}
      {(phase === "camera" || phase === "typing") && (
        <div className="absolute inset-x-4 bottom-[calc(env(safe-area-inset-bottom)_+_2rem)] flex flex-col items-center gap-3">
          {phase === "typing" ? (
            <form onSubmit={submitTyped} className="raised flex w-full max-w-sm flex-col gap-2 rounded-3xl p-3">
              {cameraFailed && <p className="px-1 text-sm text-muted">{t.scan.noCamera}</p>}
              <div className="flex gap-2">
                <input
                  autoFocus
                  inputMode="numeric"
                  aria-label={t.scan.number}
                  placeholder={t.scan.number}
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  className="field min-h-11 min-w-0 flex-1 rounded-2xl px-3 text-base text-ink"
                />
                <button type="submit" disabled={!BARCODE.test(typed.replace(/\s/g, ""))} className="tap h-11 rounded-full bg-accent px-4 font-semibold text-on-accent disabled:opacity-40">
                  {t.scan.look}
                </button>
              </div>
            </form>
          ) : (
            <button type="button" onClick={() => setPhase("typing")} className={`tap flex h-11 items-center gap-2 rounded-full px-4 text-sm ${glass}`}>
              <Icon name="keyboard" size={18} />
              {t.scan.type}
            </button>
          )}
          {basket.length > 0 && (
            <button type="button" onClick={() => setPhase("basket")} className="tap raised-sm flex h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold text-ink">
              {t.scan.items(basket.length)} · {Math.round(total.kcal)} {t.units.kcal}
            </button>
          )}
        </div>
      )}

      {sheetOpen && (
        <div className="sheet raised absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto overscroll-contain rounded-t-[28px] px-5 pt-2.5 pb-[calc(env(safe-area-inset-bottom)_+_1.5rem)] text-ink sm:mx-auto sm:max-w-xl">
          <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-[var(--nm-line)]" aria-hidden="true" />

          {(phase === "missing" || phase === "unavailable") && (
            <>
              <div className="flex items-center gap-3.5">
                <span className="pressed flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl text-muted">
                  <Icon name="barcode_scanner" size={24} />
                </span>
                <span>
                  <span className="block text-lg font-bold">{phase === "missing" ? t.scan.notFound : t.scan.unavailable}</span>
                  {code && <span className="block text-sm tabular-nums text-muted">{code}</span>}
                </span>
              </div>
              {phase === "missing" && <p className="mt-4 text-[15px] leading-relaxed">{t.scan.notFoundBody}</p>}
              <div className="mt-5 flex flex-col gap-3">
                <button type="button" onClick={() => code && onSnapLabel(code)} className="tap raised-sm flex min-h-14 items-center gap-3.5 rounded-2xl px-4 text-left">
                  <span className="well-tint tint-green flex h-9 w-9 shrink-0 items-center justify-center rounded-full"><Icon name="photo_camera" size={18} /></span>
                  <span className="flex-1">
                    <span className="block font-semibold">{t.scan.snapLabel}</span>
                    <span className="block text-sm text-muted">{t.scan.snapLabelHint}</span>
                  </span>
                </button>
                <button type="button" onClick={onDescribe} className="tap raised-sm flex min-h-14 items-center gap-3.5 rounded-2xl px-4 text-left">
                  <span className="pressed flex h-9 w-9 shrink-0 items-center justify-center rounded-full"><Icon name="chat" size={18} /></span>
                  <span className="flex-1">
                    <span className="block font-semibold">{t.scan.describe}</span>
                    <span className="block text-sm text-muted">{t.scan.describeHint}</span>
                  </span>
                </button>
              </div>
              <div className="mt-3 flex justify-center gap-6">
                <button type="button" onClick={() => setPhase(cameraFailed ? "typing" : "camera")} className="tap h-11 px-2 text-sm font-semibold text-accent-ink">
                  {t.scan.scanAgain}
                </button>
                {basket.length > 0 && (
                  <button type="button" onClick={() => setPhase("basket")} className="tap h-11 px-2 text-sm font-semibold text-accent-ink">
                    {t.scan.items(basket.length)}
                  </button>
                )}
              </div>
            </>
          )}

          {(phase === "found" || phase === "basket") && (
            <>
              {basket.length > 0 && (
                <>
                  <div className="flex items-baseline justify-between">
                    <span className="text-lg font-bold">{t.scan.items(all.length)}</span>
                    <span className="text-sm text-muted">{t.scan.oneEntry}</span>
                  </div>
                  <ul className="mt-3 flex flex-col gap-2.5">
                    {basket.map((p) => (
                      <li key={p.key} className="raised-sm flex items-center gap-3 rounded-2xl py-2 pl-3 pr-1.5">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] font-semibold">{p.product.name}</span>
                          <span className="block truncate text-[13px] text-muted">{p.quantity}</span>
                        </span>
                        <span className="text-[15px] font-semibold tabular-nums">{productItem(p.product, p.grams, "").kcal}</span>
                        <button
                          type="button"
                          aria-label={`${t.scan.remove} ${p.product.name}`}
                          onClick={() => setBasket((list) => list.filter((x) => x.key !== p.key))}
                          className="tap flex h-9 w-9 items-center justify-center rounded-full text-muted"
                        >
                          <Icon name="close" size={16} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              {phase === "found" && current && preview && (
                <div className={basket.length > 0 ? "mt-4" : ""}>
                  <div className="flex items-center gap-3.5">
                    {score ? (
                      <QualityRing quality={current.product.quality} open={qualityOpen} onToggle={() => setQualityOpen((o) => !o)} />
                    ) : (
                      <span className="well-tint tint-blue flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl">
                        <Icon name={current.product.beverage ? "local_bar" : "nutrition"} size={24} />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block text-lg font-bold leading-tight">{current.product.name}</span>
                      {(current.product.brand || score) && (
                        <span className="block text-sm text-muted">
                          {current.product.brand}
                          {current.product.brand && score && " · "}
                          {score && <span className={`font-semibold text-[var(--tint-ink)] ${BAND_TINT[score.band]}`}>{t.scan.quality.bands[score.band]}</span>}
                        </span>
                      )}
                      <span className="mt-1 block"><SourceChip source={current.product.source} /></span>
                    </span>
                  </div>
                  {qualityOpen && <QualityDetails quality={current.product.quality} />}
                  <p className="mt-5 mb-2.5 text-xs font-semibold uppercase tracking-wider text-muted">{t.scan.portion}</p>
                  <div role="radiogroup" aria-label={t.scan.portion} className="flex flex-wrap gap-2.5">
                    {portions.map((p) => {
                      const on = current.portion === p.key;
                      return (
                        <button
                          key={p.key}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => setCurrent({ ...current, portion: p.key, grams: p.grams })}
                          className={`tap h-9 rounded-full px-3.5 text-sm ${on ? "well-tint tint-green font-semibold" : "raised-sm"}`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                    <label className={`flex h-9 items-center gap-1 rounded-full pl-3.5 pr-2 text-sm ${current.portion === "other" ? "well-tint tint-green font-semibold" : "raised-sm"}`}>
                      <span className="sr-only">{t.scan.amount}</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        min={1}
                        max={5000}
                        placeholder={t.scan.other}
                        value={current.portion === "other" ? String(current.grams) : ""}
                        onChange={(e) => {
                          const grams = Number(e.target.value);
                          if (grams > 0 && grams <= 5000) setCurrent({ ...current, portion: "other", grams });
                        }}
                        className="w-14 bg-transparent text-center outline-none placeholder:text-ink"
                      />
                      {current.product.unit}
                    </label>
                  </div>
                  <div className="pressed mt-5 flex flex-col gap-2 rounded-2xl px-4 py-3.5">
                    <span>
                      <span className="text-3xl font-bold tabular-nums">{preview.kcal}</span> <span className="text-[15px] text-muted">{t.units.kcal}</span>
                    </span>
                    <Macros item={preview} />
                  </div>
                </div>
              )}

              {phase === "basket" && basket.length > 0 && (
                <div className="pressed mt-4 flex flex-col gap-2 rounded-2xl px-4 py-3.5">
                  <span>
                    <span className="text-3xl font-bold tabular-nums">{Math.round(total.kcal)}</span> <span className="text-[15px] text-muted">{t.units.kcal}</span>
                  </span>
                  <Macros item={total} />
                </div>
              )}

              {log.isError && <p role="alert" className="mt-3 text-sm text-danger">{t.scan.failed}</p>}
              <div className="mt-5 flex gap-3">
                <button type="button" onClick={scanAnother} className="tap raised-sm flex h-12 shrink-0 items-center gap-2 rounded-full px-4 text-[15px]">
                  <Icon name="barcode_scanner" size={18} className="text-accent-ink" />
                  {t.scan.scanAnother}
                </button>
                <button
                  type="button"
                  disabled={all.length === 0 || log.isPending}
                  onClick={() => finish(false)}
                  className="tap h-12 flex-1 rounded-full bg-accent text-base font-semibold text-on-accent shadow-[3px_3px_8px_var(--nm-lo),-3px_-3px_6px_var(--nm-hi)] disabled:opacity-50"
                >
                  {all.length > 1 ? t.scan.logAll(all.length) : t.scan.logIt}
                </button>
              </div>
              <div className="mt-2 flex justify-center">
                <button type="button" disabled={all.length === 0 || log.isPending} onClick={() => finish(true)} className="tap flex h-11 items-center gap-1.5 px-2 text-sm text-accent-ink disabled:opacity-50">
                  <Icon name="chat" size={16} />
                  {t.scan.addNote}
                </button>
              </div>
              <p className="mt-1 text-center text-[11px] text-muted">{t.scan.credit}</p>
            </>
          )}
        </div>
      )}
    </div>,
    document.body,
  );
}
