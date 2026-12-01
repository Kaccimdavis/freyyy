"use client";

import { useRef, useState } from "react";
import { ImagePlus, LoaderCircle, X, RotateCcw } from "lucide-react";
import { Button, ErrorBanner, SectionLabel } from "@/components/ui/primitives";

const FRAMES = ["4h", "1h", "15m", "5m"] as const;
type Frame = (typeof FRAMES)[number];
type Chart = { name: string; data: string };
type Reading = {
  timeframe: string; bars: number; currentPrice: number; bias: string; structure: string;
  structureBias: string; delta: number | null; poc: number | null; vah: number | null; val: number | null;
  bidPressurePct: number | null; askPressurePct: number | null; validationNotes: string[];
  levels: Array<{ label: string; kind: string; price: number; side: string; swept: boolean }>;
  events: Array<{ type: string; direction: string; price: number; detail: string }>;
  zones: Array<{ label: string; direction: string; high: number; low: number; mitigated: boolean }>;
};
type Analysis = {
  verdict: "BULLISH" | "BEARISH" | "NO TRADE"; confidence: number; thesis: string;
  timeframeAnalysis: Array<{ timeframe: string; bias: string; reading: string }>;
  orderFlow: string; entryZone: { low: number; high: number; reason: string }; stopLoss: number;
  targets: Array<{ label: string; price: number; reason: string }>;
  invalidation: string; risk: string; executionPlan: string; noTradeReason: string;
};
type BatchResult = {
  analysis: Analysis; readings: Reading[]; source: string; dataAgeMs: number;
  orderBookStatus: string; generatedAt: string;
};

function price(value: number | null | undefined) {
  return value == null || !Number.isFinite(value) || value === 0 ? "—" : value.toFixed(2);
}
function signed(value: number | null) {
  return value == null || !Number.isFinite(value) ? "—" : `${value > 0 ? "+" : ""}${value.toFixed(2)}`;
}

export function ScreenshotAnalyzePanel() {
  const [charts, setCharts] = useState<Partial<Record<Frame, Chart>>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BatchResult | null>(null);
  const [error, setError] = useState("");
  const refs = useRef<Partial<Record<Frame, HTMLInputElement | null>>>({});

  async function choose(frame: Frame, file?: File) {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setError("Use a PNG, JPEG or WebP screenshot."); return;
    }
    if (file.size > 3_300_000) { setError("Each screenshot must be under 3.3 MB."); return; }
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read image."));
        reader.onerror = () => reject(new Error("Could not read image."));
        reader.readAsDataURL(file);
      });
      setCharts(previous => ({ ...previous, [frame]: { name: file.name, data } }));
      setResult(null); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not read screenshot."); }
  }

  async function analyzeAll() {
    if (busy || !FRAMES.every(frame => charts[frame]?.data)) return;
    setBusy(true); setError(""); setResult(null);
    try {
      const response = await fetch("/api/analyst/screenshot/batch", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ symbol: "XAUUSD", charts: FRAMES.map(timeframe => ({ timeframe, imageDataUrl: charts[timeframe]!.data })) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Combined chart analysis failed.");
      setResult(data as BatchResult);
    } catch (e) { setError(e instanceof Error ? e.message : "Combined chart analysis failed."); }
    finally { setBusy(false); }
  }

  const analysis = result?.analysis;
  const verdictClass = analysis?.verdict === "BULLISH" ? "text-bull" : analysis?.verdict === "BEARISH" ? "text-bear" : "text-ink";

  return (
    <section className="freyr-panel space-y-3.5 p-4 sm:p-5" aria-label="Four-chart screenshot analysis">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <SectionLabel>Analyze · XAUUSD</SectionLabel>
          <h2 className="mt-1 text-[16px] font-semibold text-ink">Multi-timeframe chart review</h2>
          <p className="mt-1 max-w-[58ch] text-[12px] leading-relaxed text-ink-secondary">
            Upload your four Gold charts. ModFlow market evidence and the chart images are reconciled together into one top-down market reading and one trade plan.
          </p>
        </div>
        <span className="rounded-md border border-outline px-2 py-1 text-[10px] text-ink-secondary">4H → 1H → 15M → 5M</span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {FRAMES.map(frame => {
          const chart = charts[frame];
          const reading = result?.readings.find(item => item.timeframe === frame);
          return (
            <div key={frame} className="freyr-inset min-w-0 space-y-2.5 p-3">
              <div className="flex items-center justify-between gap-2">
                <div><div className="text-[13px] font-semibold text-ink">{frame.toUpperCase()} chart</div><div className="text-[10.5px] text-ink-secondary">Gold · XAUUSD</div></div>
                {chart && <button type="button" aria-label={`Remove ${frame} screenshot`} className="rounded-md p-1.5 text-ink-secondary hover:bg-panel" onClick={() => { setCharts(p => ({ ...p, [frame]: undefined })); setResult(null); }}><X size={14} /></button>}
              </div>
              {chart
                ? <><img src={chart.data} alt={`${frame} uploaded chart`} className="h-36 w-full rounded-lg bg-black object-contain" /><p className="truncate text-[10px] text-ink-tertiary">{chart.name}</p></>
                : <button type="button" className="freyr-analysis-tile flex min-h-36 w-full flex-col items-center justify-center gap-2" onClick={() => refs.current[frame]?.click()}>
                    <ImagePlus size={22} /><span className="text-[12px] font-medium">Add {frame.toUpperCase()} screenshot</span><span className="text-[10px] text-ink-secondary">PNG, JPEG or WebP · max 3.3 MB</span>
                  </button>}
              <input ref={node => { refs.current[frame] = node; }} className="sr-only" type="file" accept="image/png,image/jpeg,image/webp" onChange={e => { void choose(frame, e.target.files?.[0]); e.currentTarget.value = ""; }} />

              {reading && <div className="space-y-2 border-t border-outline pt-2.5">
                <div className="flex items-center justify-between gap-2"><span className="text-[11px] font-semibold text-ink">ModFlow reading</span><span className="text-[10px] text-ink-secondary">{reading.bias}</span></div>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  {[
                    ["Structure", reading.structure], ["Structure bias", reading.structureBias],
                    ["Current price", price(reading.currentPrice)], ["Net delta", signed(reading.delta)],
                    ["POC", price(reading.poc)], ["VAH", price(reading.vah)], ["VAL", price(reading.val)],
                    ["Bid pressure", reading.bidPressurePct == null ? "—" : `${reading.bidPressurePct.toFixed(1)}%`],
                    ["Ask pressure", reading.askPressurePct == null ? "—" : `${reading.askPressurePct.toFixed(1)}%`],
                  ].map(([label, value]) => <div key={label} className="rounded-md bg-panel p-2"><div className="text-[9px] uppercase tracking-wide text-ink-tertiary">{label}</div><div className="mt-0.5 break-words font-medium text-ink">{value}</div></div>)}
                </div>
                {reading.events.length > 0 && <div className="rounded-md border border-outline bg-panel/60 p-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-secondary">Recent structure events</div>
                  {reading.events.slice(-3).reverse().map((event, i) => <div key={i} className="mt-1 flex items-start justify-between gap-2 text-[10px]"><span className="text-ink-secondary">{event.type} · {event.direction}</span><span className="shrink-0 font-medium text-ink">{price(event.price)}</span></div>)}
                </div>}
                {reading.levels.length > 0 && <div className="rounded-md border border-outline bg-panel/60 p-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-secondary">Key liquidity levels</div>
                  {reading.levels.slice(0, 5).map((level, i) => <div key={i} className="mt-1 flex items-center justify-between gap-2 text-[10px]"><span className="min-w-0 truncate text-ink-secondary">{level.label} · {level.kind}{level.swept ? " · swept" : ""}</span><span className="shrink-0 font-medium text-ink">{price(level.price)}</span></div>)}
                </div>}
                {reading.zones.length > 0 && <div className="rounded-md border border-outline bg-panel/60 p-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-secondary">Supply / demand zones</div>
                  {reading.zones.slice(0, 3).map((zone, i) => <div key={i} className="mt-1 flex items-center justify-between gap-2 text-[10px]"><span className="truncate text-ink-secondary">{zone.label} · {zone.direction}{zone.mitigated ? " · mitigated" : ""}</span><span className="shrink-0 font-medium text-ink">{price(zone.low)}–{price(zone.high)}</span></div>)}
                </div>}
                {reading.validationNotes.length > 0 && <p className="text-[10px] leading-relaxed text-ink-tertiary">{reading.validationNotes.join(" · ")}</p>}
              </div>}
            </div>
          );
        })}
      </div>

      {error && <ErrorBanner message={error} />}
      <Button size="md" variant="primary" className="w-full" disabled={busy || !FRAMES.every(frame => charts[frame]?.data)} onClick={() => void analyzeAll()}>
        {busy ? <><LoaderCircle size={15} className="animate-spin" /> Analyzing all four charts together…</> : result ? <><RotateCcw size={14} /> Analyze all four again</> : "Analyze all four charts"}
      </Button>
      <p className="text-[10px] text-ink-tertiary">{FRAMES.filter(frame => charts[frame]?.data).length} of 4 screenshots uploaded · all four are required for one combined review.</p>

      {analysis && result && <div className="space-y-3.5 border-t border-outline pt-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><div className="text-[10px] uppercase tracking-wider text-ink-tertiary">Collective market direction</div><div className={`mt-1 text-2xl font-bold ${verdictClass}`}>{analysis.verdict}</div></div>
          <div className="text-right"><div className="text-[10px] uppercase tracking-wider text-ink-tertiary">Confidence</div><div className="mt-1 text-2xl font-semibold text-ink">{analysis.confidence}%</div></div>
        </div>
        <div className="rounded-lg border border-outline bg-panel/60 p-3"><div className="text-[10px] font-semibold uppercase tracking-wider text-ink-secondary">Why this direction</div><p className="mt-1 text-[12px] leading-relaxed text-ink">{analysis.thesis}</p>{analysis.verdict === "NO TRADE" && analysis.noTradeReason && <p className="mt-2 text-[11px] text-ink-secondary">{analysis.noTradeReason}</p>}</div>
        <div><div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">Top-down market assessment</div><div className="grid gap-2 sm:grid-cols-2">{analysis.timeframeAnalysis.map(item => <div key={item.timeframe} className="rounded-lg border border-outline p-3"><div className="flex items-center justify-between"><span className="text-[12px] font-semibold text-ink">{item.timeframe}</span><span className="text-[10px] font-semibold text-ink-secondary">{item.bias}</span></div><p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">{item.reading}</p></div>)}</div></div>
        <div className="rounded-lg border border-outline p-3"><div className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">Order-flow summary</div><p className="mt-1 text-[11px] leading-relaxed text-ink">{analysis.orderFlow}</p><div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">{[["Source", result.source], ["Order book", result.orderBookStatus], ["Data age", `${Math.round(result.dataAgeMs / 1000)}s`], ["Generated", new Date(result.generatedAt).toLocaleTimeString()] ].map(([label, value]) => <div key={label} className="rounded-md bg-panel p-2"><div className="text-[9px] uppercase text-ink-tertiary">{label}</div><div className="mt-1 break-words text-[10px] font-semibold text-ink">{value}</div></div>)}</div></div>
        <div><div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">Trade plan</div><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[["Entry zone", analysis.verdict === "NO TRADE" ? "—" : `${price(analysis.entryZone.low)} – ${price(analysis.entryZone.high)}`], ["Stop loss", price(analysis.stopLoss)], ["First target", price(analysis.targets[0]?.price)], ["Targets", String(analysis.targets.length)]].map(([label, value]) => <div key={label} className="rounded-lg bg-panel p-3"><div className="text-[9px] uppercase tracking-wider text-ink-tertiary">{label}</div><div className="mt-1 break-words text-[12px] font-semibold text-ink">{value}</div></div>)}</div>
          {analysis.verdict !== "NO TRADE" && <><p className="mt-2 text-[11px] text-ink-secondary">{analysis.entryZone.reason}</p><div className="mt-2 space-y-2">{analysis.targets.map(target => <div key={target.label} className="flex items-start justify-between gap-3 rounded-md border border-outline p-2"><div><div className="text-[11px] font-medium text-ink">{target.label}</div><div className="text-[10px] text-ink-secondary">{target.reason}</div></div><div className="text-[11px] font-semibold text-ink">{price(target.price)}</div></div>)}</div></>}
        </div>
        <div className="grid gap-2 sm:grid-cols-2"><div className="rounded-lg bg-panel p-3"><div className="text-[10px] font-semibold uppercase text-ink-secondary">Invalidation</div><p className="mt-1 text-[11px] leading-relaxed text-ink">{analysis.invalidation}</p></div><div className="rounded-lg bg-panel p-3"><div className="text-[10px] font-semibold uppercase text-ink-secondary">Risk</div><p className="mt-1 text-[11px] leading-relaxed text-ink">{analysis.risk}</p></div></div>
        <div className="rounded-lg border border-outline p-3"><div className="text-[10px] font-semibold uppercase text-ink-secondary">Execution plan</div><p className="mt-1 text-[11px] leading-relaxed text-ink">{analysis.executionPlan}</p></div>
        <p className="text-[10px] text-ink-tertiary">One combined four-chart review · Hosted ModFlow evidence · Screenshot analysis is not a published trading signal.</p>
      </div>}
    </section>
  );
}
