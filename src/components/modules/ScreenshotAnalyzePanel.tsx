"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus, LoaderCircle, X } from "lucide-react";
import { Button, ErrorBanner, SectionLabel } from "@/components/ui/primitives";

const FRAMES = ["4h", "1h", "15m", "5m"] as const;
type Frame = (typeof FRAMES)[number];
type Snapshot = {
  timeframe: string;
  source: string;
  asOf: string;
  bias: string;
  structure: string;
  estimatedDelta: number | null;
  poc: number | null;
  vah: number | null;
  val: number | null;
  bidDepthPct: number | null;
  askDepthPct: number | null;
  labelReading: string;
};
type LiquidityReading = {
  structureBias: string;
  lastStructureEvent: { type: string; direction: string; price: number; label: string; detail: string } | null;
  levels: Array<{ id: string; kind: string; label: string; price: number; side: string; swept: boolean; priority: string }>;
  events: Array<{ id: string; type: string; direction: string; price: number; label: string; detail: string }>;
  zones: Array<{ id: string; kind: string; direction: string; high: number; low: number; label: string; mitigated: boolean; strength: string }>;
  sessions: Array<{ session: string; high: number | null; low: number | null; range: number | null; sweptHigh: boolean; sweptLow: boolean; candleCount: number }>;
};
type Review = { snapshot: Snapshot; liquidity: LiquidityReading; market: string; explanation: string; saved: { id: number } | null };
type Slot = { name: string; data: string; review?: Review; busy?: boolean; error?: string };

function price(value: number | null) {
  return value == null || !Number.isFinite(value) ? "Unavailable" : value.toFixed(2);
}

export function ScreenshotAnalyzePanel() {
  const [slots, setSlots] = useState<Partial<Record<Frame, Slot>>>({});
  const [visionAvailable, setVisionAvailable] = useState<boolean | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const inputRefs = useRef<Partial<Record<Frame, HTMLInputElement | null>>>({});

  useEffect(() => {
    void fetch("/api/analyst/screenshot", { cache: "no-store" })
      .then((response) => response.json())
      .then((data) => setVisionAvailable(Boolean(data.visionAvailable)))
      .catch(() => setVisionAvailable(false));
  }, []);

  async function choose(frame: Frame, file?: File) {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setSlots((previous) => ({ ...previous, [frame]: { ...previous[frame], name: file.name, data: "", error: "Use a PNG, JPEG or WebP screenshot." } }));
      return;
    }
    if (file.size > 3_300_000) {
      setSlots((previous) => ({ ...previous, [frame]: { ...previous[frame], name: file.name, data: "", error: "Each screenshot must be under 3.3 MB." } }));
      return;
    }
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read image."));
      reader.onerror = () => reject(new Error("Could not read image."));
      reader.readAsDataURL(file);
    });
    setSlots((previous) => ({ ...previous, [frame]: { name: file.name, data } }));
  }

  async function analyzeAll() {
    const selected = FRAMES.map((frame) => ({ frame, slot: slots[frame] }));
    if (batchBusy || selected.some(({ slot }) => !slot?.data)) return;

    setBatchBusy(true);
    setSlots((previous) => Object.fromEntries(
      FRAMES.map((frame) => [frame, previous[frame] ? { ...previous[frame], error: undefined } : undefined]),
    ));

    await Promise.all(selected.map(async ({ frame, slot }) => {
      if (!slot?.data) return;
      try {
        const response = await fetch("/api/analyst/screenshot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ symbol: "XAUUSD", timeframe: frame, imageDataUrl: slot.data, readLabels: true }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Screenshot analysis failed.");
        setSlots((previous) => ({ ...previous, [frame]: { ...slot, review: result, error: undefined } }));
      } catch (error) {
        setSlots((previous) => ({
          ...previous,
          [frame]: { ...slot, error: error instanceof Error ? error.message : "Screenshot analysis failed." },
        }));
      }
    }));

    setBatchBusy(false);
  }

  return (
    <section className="freyr-panel space-y-3.5 p-4 sm:p-5" aria-label="Four-chart screenshot analysis">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <SectionLabel>Analyze · XAUUSD</SectionLabel>
          <h2 className="mt-1 text-[16px] font-semibold text-ink">Multi-timeframe chart review</h2>
          <p className="mt-1 max-w-[58ch] text-[12px] leading-relaxed text-ink-secondary">Upload up to four chart screenshots. OpenAI Vision reads only the chart header labels; Freyr’s internal ModFlow and Liquidity engines calculate the market reading from verified market data.</p>
        </div>
        <span className="rounded-md border border-outline px-2 py-1 text-[10px] text-ink-secondary">{visionAvailable === false ? "Vision unavailable · manual timeframe" : visionAvailable === null ? "Checking Vision…" : "Vision label assist"}</span>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {FRAMES.map((frame) => {
          const slot = slots[frame];
          return (
            <div key={frame} className="freyr-inset min-w-0 space-y-2.5 p-3">
              <div className="flex items-center justify-between gap-2">
                <div><div className="text-[13px] font-semibold text-ink">{frame.toUpperCase()} chart</div><div className="text-[10.5px] text-ink-secondary">Gold · XAUUSD</div></div>
                {slot?.data && <button type="button" aria-label={`Remove ${frame} screenshot`} className="rounded-md p-1.5 text-ink-secondary hover:bg-panel" onClick={() => setSlots((previous) => ({ ...previous, [frame]: undefined }))}><X size={14} /></button>}
              </div>
              {slot?.data ? <img src={slot.data} alt={`${frame} uploaded chart`} className="h-36 w-full rounded-lg bg-black object-contain" /> : <button type="button" className="freyr-analysis-tile flex min-h-36 w-full flex-col items-center justify-center gap-2" onClick={() => inputRefs.current[frame]?.click()}><ImagePlus size={22} /><span className="text-[12px] font-medium">Add {frame} screenshot</span><span className="text-[10px] text-ink-secondary">PNG, JPEG or WebP · max 3.3 MB</span></button>}
              <input ref={(node) => { inputRefs.current[frame] = node; }} className="sr-only" type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => { void choose(frame, event.target.files?.[0]); event.currentTarget.value = ""; }} />
              {slot?.error && <ErrorBanner message={slot.error} />}
              {slot?.review && <div className="space-y-2 border-t border-outline pt-2.5">
                <div className="flex items-center justify-between gap-2"><span className="text-[11px] font-semibold text-ink">ModFlow reading</span><span className="text-[10px] text-ink-secondary">{slot.review.snapshot.bias}</span></div>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  {[[ "Structure", slot.review.snapshot.structure ], [ "Net delta", slot.review.snapshot.estimatedDelta == null ? "Unavailable" : slot.review.snapshot.estimatedDelta.toFixed(2) ], [ "POC", price(slot.review.snapshot.poc) ], [ "VAH", price(slot.review.snapshot.vah) ], [ "VAL", price(slot.review.snapshot.val) ], [ "Data source", slot.review.snapshot.source ]].map(([label, value]) => <div key={label} className="rounded-md bg-panel p-2"><div className="text-[9px] uppercase tracking-wide text-ink-tertiary">{label}</div><div className="mt-0.5 break-words font-medium text-ink">{value}</div></div>)}
                </div>
                <div className="rounded-md border border-outline bg-panel/60 p-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-secondary">Liquidity & market structure</div>
                  <p className="mt-1 text-[11px] text-ink">{slot.review.liquidity.structureBias}</p>
                  {slot.review.liquidity.lastStructureEvent && <p className="mt-1 text-[10px] text-ink-secondary">{slot.review.liquidity.lastStructureEvent.label} · {slot.review.liquidity.lastStructureEvent.direction} · {price(slot.review.liquidity.lastStructureEvent.price)}</p>}
                  {slot.review.liquidity.levels.length > 0 && <div className="mt-2 space-y-1">
                    {slot.review.liquidity.levels.slice(0, 5).map((level) => <div key={level.id} className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="min-w-0 truncate text-ink-secondary">{level.label} · {level.kind}{level.swept ? " · swept" : ""}</span>
                      <span className="shrink-0 font-medium text-ink">{price(level.price)}</span>
                    </div>)}
                  </div>}
                  {slot.review.liquidity.zones.length > 0 && <div className="mt-2 border-t border-outline pt-2">
                    <div className="mb-1 text-[9px] uppercase tracking-wide text-ink-tertiary">Supply / demand zones</div>
                    {slot.review.liquidity.zones.slice(0, 3).map((zone) => <div key={zone.id} className="flex items-center justify-between gap-2 text-[10px]">
                      <span className="truncate text-ink-secondary">{zone.label} · {zone.direction}{zone.mitigated ? " · mitigated" : ""}</span>
                      <span className="shrink-0 font-medium text-ink">{price(zone.low)}–{price(zone.high)}</span>
                    </div>)}
                  </div>}
                </div>
                <p className="text-[10.5px] leading-relaxed text-ink-secondary">{slot.review.explanation}</p>
                {slot.review.saved && <p className="text-[10px] text-bull">Saved to analysis history.</p>}
              </div>}
            </div>
          );
        })}
      </div>
      <Button size="md" variant="primary" className="w-full" disabled={batchBusy || FRAMES.some((frame) => !slots[frame]?.data)} onClick={() => void analyzeAll()}>
        {batchBusy ? <><LoaderCircle size={15} className="animate-spin" /> Analyzing all four charts…</> : FRAMES.every((frame) => slots[frame]?.review) ? "Analyze all four again" : "Analyze all four charts"}
      </Button>
      <p className="text-[10px] text-ink-tertiary">{FRAMES.filter((frame) => slots[frame]?.data).length} of 4 screenshots uploaded · all four are required to run the combined review.</p>
      <p className="text-[10.5px] leading-relaxed text-ink-tertiary">Where the selected source does not provide aggressor-side volume, Delta and CVD are estimates from candle volume. Order-book pressure is shown only when a current live depth snapshot is available. Screenshot analysis is a chart review, not a published trading signal.</p>
    </section>
  );
}
