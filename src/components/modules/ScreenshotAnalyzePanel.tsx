"use client";

import { useMemo, useRef, useState } from "react";
import { ImagePlus, LoaderCircle, RotateCcw, X, TrendingUp, TrendingDown, Minus, Activity } from "lucide-react";
import { Button, ErrorBanner, SectionLabel } from "@/components/ui/primitives";

const TIMEFRAMES = ["4h", "1h", "15m", "5m"] as const;
const FRAME_OPTIONS = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "1d"] as const;
type Frame = (typeof FRAME_OPTIONS)[number];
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
type ChartHistory = { id: string; createdAt: string; frames: Frame[]; charts: Partial<Record<Frame, Chart>> };

function price(value: number | null | undefined) {
  return value == null || !Number.isFinite(value) || value === 0 ? "—" : value.toFixed(2);
}
function signed(value: number | null) {
  return value == null || !Number.isFinite(value) ? "—" : `${value > 0 ? "+" : ""}${value.toFixed(2)}`;
}
function flowScore(reading: Reading) {
  const bid = reading.bidPressurePct, ask = reading.askPressurePct;
  const imbalance = bid == null || ask == null ? 0 : Math.min(100, Math.abs(bid - ask));
  const deltaSupport = reading.delta == null ? 0 : Math.min(20, Math.abs(reading.delta) / (Math.abs(reading.delta) + 100) * 20);
  return Math.round(imbalance * 0.8 + deltaSupport);
}
function gradeFor(analysis: Analysis) {
  if (analysis.verdict === "NO TRADE") return "—";
  const direction = analysis.verdict === "BULLISH" ? "BULL" : "BEAR";
  const aligned = analysis.timeframeAnalysis.filter(x => x.bias.toUpperCase().includes(direction)).length;
  const score = analysis.confidence * 0.7 + (aligned / Math.max(1, analysis.timeframeAnalysis.length)) * 30;
  if (score >= 92) return "A+";
  if (score >= 88) return "A";
  if (score >= 84) return "A−";
  if (score >= 80) return "B+";
  if (score >= 76) return "B";
  if (score >= 72) return "B−";
  if (score >= 66) return "C+";
  return "C";
}

export function ScreenshotAnalyzePanel() {
  const [charts, setCharts] = useState<Partial<Record<Frame, Chart>>>({});
  const [slotFrames, setSlotFrames] = useState<Frame[]>([...TIMEFRAMES]);
  const [market, setMarket] = useState("XAUUSD");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BatchResult | null>(null);
  const [chartHistory, setChartHistory] = useState<ChartHistory[]>([]);
  const [error, setError] = useState("");
  const refs = useRef<Partial<Record<number, HTMLInputElement | null>>>({});

  async function choose(slot: number, file?: File) {
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) { setError("Use a PNG, JPEG or WebP screenshot."); return; }
    if (file.size > 3_300_000) { setError("Each screenshot must be under 3.3 MB."); return; }
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read image."));
        reader.onerror = () => reject(new Error("Could not read image."));
        reader.readAsDataURL(file);
      });
      setCharts(previous => ({ ...previous, [slotFrames[slot]]: { name: file.name, data } }));
      setResult(null); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not read screenshot."); }
  }

  function changeFrame(slot: number, next: Frame) {
    if (slotFrames.some((frame, index) => index !== slot && frame === next)) { setError("Each chart must use a different timeframe."); return; }
    const old = slotFrames[slot];
    setSlotFrames(previous => previous.map((frame, index) => index === slot ? next : frame));
    setCharts(previous => {
      const updated = { ...previous };
      if (updated[old]) { updated[next] = updated[old]; delete updated[old]; }
      return updated;
    });
    setResult(null); setError("");
  }

  async function analyzeAll() {
    if (busy || !slotFrames.every(frame => charts[frame]?.data) || new Set(slotFrames).size !== 4) return;
    setBusy(true); setError(""); setResult(null);
    try {
      const response = await fetch("/api/analyst/screenshot/batch", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ symbol: market, charts: slotFrames.map(timeframe => ({ timeframe, imageDataUrl: charts[timeframe]!.data })) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Combined chart analysis failed.");
      setChartHistory(previous => [{ id: `${Date.now()}`, createdAt: new Date().toLocaleString(), frames: [...slotFrames], charts: { ...charts } }, ...previous].slice(0, 10));
      setResult(data as BatchResult);
    } catch (e) { setError(e instanceof Error ? e.message : "Combined chart analysis failed."); }
    finally { setBusy(false); }
  }

  function reset() {
    setCharts({}); setResult(null); setError(""); setSlotFrames([...TIMEFRAMES]);
  }

  const analysis = result?.analysis;
  const verdictClass = analysis?.verdict === "BULLISH" ? "text-bull" : analysis?.verdict === "BEARISH" ? "text-bear" : "text-ink";
  const strongestFlow = useMemo(() => result?.readings.length ? [...result.readings].sort((a, b) => flowScore(b) - flowScore(a))[0] : null, [result]);
  const uploadedCount = slotFrames.filter(frame => charts[frame]?.data).length;

  return (
    <section className="space-y-4" aria-label="Chart analysis">
      <header className="space-y-1">
        <SectionLabel>FREYR · MARKET INTELLIGENCE</SectionLabel>
        <h1 className="text-xl font-bold tracking-tight text-ink">Chart Analysis</h1>
        <p className="text-[12px] leading-relaxed text-ink-secondary">Choose a market, add a chart per timeframe and get a top-down read with entry, stop and targets.</p>
      </header>

      <section className="freyr-panel space-y-4 p-4 sm:p-5">
        <div className="space-y-2">
          <label htmlFor="analysis-market" className="block text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">Market</label>
          <select id="analysis-market" value={market} onChange={event => { setMarket(event.target.value); setResult(null); }} className="w-full rounded-xl border border-outline bg-inset px-3 py-3 text-[13px] font-semibold text-ink outline-none focus:border-accent">
            <option value="XAUUSD">XAU/USD — Gold · Liquid market (Hyperliquid)</option>
          </select>
          <div className="flex flex-wrap gap-2 pt-0.5">
            <span className="rounded-full border border-outline px-3 py-1.5 text-[10px] font-bold tracking-wide text-ink-secondary">GOLD</span>
            <span className="rounded-full border border-outline px-3 py-1.5 text-[10px] font-bold tracking-wide text-ink-secondary">LIQUID · DOM BOOK</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-x-3 gap-y-3 sm:gap-x-4 sm:gap-y-4">
          {slotFrames.map((frame, slot) => {
            const chart = charts[frame];
            return (
              <div key={slot} className="min-w-0 space-y-2">
                <div className="flex items-center gap-1.5">
                  <select id={`analysis-timeframe-${slot}`} aria-label={`Chart ${slot + 1} timeframe`} value={frame} onChange={event => changeFrame(slot, event.target.value as Frame)} className="w-full rounded-xl border border-outline bg-inset px-3 py-3 text-[12px] font-semibold text-ink outline-none focus:border-accent">
                    {FRAME_OPTIONS.map(option => <option key={option} value={option}>{option.toUpperCase()}</option>)}
                  </select>
                  {chart && <button type="button" aria-label={`Remove ${frame} chart`} className="shrink-0 rounded-lg border border-outline p-2.5 text-ink-secondary hover:bg-panel" onClick={() => { setCharts(p => ({ ...p, [frame]: undefined })); setResult(null); }}><X size={14} /></button>}
                </div>
                {chart
                  ? <div className="freyr-analysis-tile min-w-0 space-y-2 p-2">
                      <img src={chart.data} alt={`${frame} uploaded chart`} className="h-28 w-full rounded-lg bg-black object-contain sm:h-36" />
                      <p className="truncate text-center text-[10px] text-ink-tertiary">{chart.name}</p>
                    </div>
                  : <button type="button" className="freyr-analysis-tile flex min-h-36 w-full flex-col items-center justify-center gap-2 rounded-2xl px-1 sm:min-h-44" onClick={() => refs.current[slot]?.click()}>
                      <span className="grid size-14 place-items-center rounded-full border border-outline bg-panel text-accent"><ImagePlus size={23} /></span>
                      <span className="text-[12px] font-semibold">Add {frame.toUpperCase()}</span>
                      <span className="text-center text-[9px] text-ink-secondary">PNG, JPEG or WebP · max 3.3 MB</span>
                    </button>}
                <input ref={node => { refs.current[slot] = node; }} className="sr-only" type="file" accept="image/png,image/jpeg,image/webp" onChange={event => { void choose(slot, event.target.files?.[0]); event.currentTarget.value = ""; }} />
              </div>
            );
          })}
        </div>

        {error && <ErrorBanner message={error} />}
        <Button size="md" variant="primary" className="w-full" disabled={busy || uploadedCount !== 4 || new Set(slotFrames).size !== 4} onClick={() => void analyzeAll()}>
          {busy ? <><LoaderCircle size={15} className="animate-spin" /> Analyzing all charts…</> : "Analyze"}
        </Button>
        <p className="text-center text-[10px] text-ink-tertiary">{uploadedCount} of 4 charts uploaded · Each chart uses its selected timeframe.</p>
      </section>

      {chartHistory.length > 0 && <details className="freyr-panel group p-3">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-[11px] font-semibold text-ink">
          <span>Past analyzed charts <span className="ml-1 text-ink-tertiary">({chartHistory.length})</span></span>
          <span className="text-ink-tertiary transition-transform group-open:rotate-180">⌄</span>
        </summary>
        <div className="mt-3 space-y-3">
          {chartHistory.map(item => <div key={item.id} className="rounded-lg border border-outline bg-panel/50 p-2.5">
            <div className="mb-2 text-[10px] text-ink-secondary">{item.createdAt}</div>
            <div className="grid grid-cols-2 gap-2">
              {item.frames.map(frame => item.charts[frame] && <div key={frame} className="min-w-0">
                <div className="mb-1 text-[9px] font-bold uppercase text-ink-secondary">{frame}</div>
                <img src={item.charts[frame]!.data} alt={`${frame} analyzed chart`} className="h-20 w-full rounded bg-black object-contain" />
              </div>)}
            </div>
          </div>)}
        </div>
      </details>}

      <aside className="rounded-lg border border-outline bg-panel/60 p-3">
        <div className="text-[10px] font-bold uppercase tracking-wider text-ink-secondary">Analysis tip</div>
        <p className="mt-1 text-[11px] leading-relaxed text-ink">Highest timeframe first: 4H, 1H, 15M, then 5M. More timeframe confluence creates a sharper top-down read. Keep the charts in descending timeframe order for the clearest assessment.</p>
      </aside>

      {analysis && result && <>
        <section className="freyr-panel space-y-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <SectionLabel>Collective market verdict</SectionLabel>
              <div className={`mt-1 text-2xl font-extrabold tracking-tight ${verdictClass}`}>{analysis.verdict}</div>
              <p className="mt-1 max-w-[52ch] text-[11px] leading-relaxed text-ink-secondary">{analysis.thesis}</p>
            </div>
            <div className="rounded-lg border border-outline bg-inset px-3 py-2 text-center">
              <div className="text-[9px] font-semibold uppercase tracking-wider text-ink-tertiary">Confluence grade</div>
              <div className="text-2xl font-black text-ink">{gradeFor(analysis)}</div>
              <div className="text-[10px] text-ink-secondary">{analysis.confidence}% confidence</div>
            </div>
          </div>
          {analysis.verdict === "NO TRADE" && analysis.noTradeReason && <div className="rounded-md border border-outline p-3 text-[11px] text-ink-secondary">{analysis.noTradeReason}</div>}
        </section>

        <section className="freyr-panel space-y-3 p-4 sm:p-5">
          <div><SectionLabel>01 · Top-down analysis</SectionLabel><h2 className="mt-1 text-[14px] font-bold text-ink">What each timeframe is showing</h2></div>
          <div className="space-y-2">
            {analysis.timeframeAnalysis.map((item, index) => {
              const bullish = item.bias.toUpperCase().includes("BULL");
              const bearish = item.bias.toUpperCase().includes("BEAR");
              return <div key={item.timeframe} className="rounded-lg border border-outline bg-panel/50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2"><span className="grid size-6 place-items-center rounded-md bg-inset text-[10px] font-bold text-ink-secondary">{index + 1}</span><span className="text-[12px] font-bold text-ink">{item.timeframe}</span></div>
                  <span className={`inline-flex items-center gap-1 text-[10px] font-bold ${bullish ? "text-bull" : bearish ? "text-bear" : "text-ink-secondary"}`}>{bullish ? <TrendingUp size={13}/> : bearish ? <TrendingDown size={13}/> : <Minus size={13}/>} {item.bias}</span>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-ink-secondary">{item.reading}</p>
              </div>;
            })}
          </div>
        </section>

        <section className="freyr-panel space-y-3 p-4 sm:p-5">
          <div><SectionLabel>02 · ModFlow order-flow engine</SectionLabel><h2 className="mt-1 text-[14px] font-bold text-ink">Order-flow evidence</h2></div>
          <div className="rounded-lg border border-outline bg-panel/50 p-3">
            <div className="flex items-center gap-2"><Activity size={15} className="text-ink-secondary"/><span className="text-[11px] font-semibold text-ink">Strongest measured timeframe</span></div>
            <div className="mt-1 text-lg font-bold text-ink">{strongestFlow?.timeframe.toUpperCase() ?? "—"}</div>
            <p className="mt-1 text-[10px] leading-relaxed text-ink-secondary">Ranked from the available bid/ask pressure imbalance and absolute delta. This is a relative strength ranking, not a standalone buy or sell signal.</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {[
              ["VWAP", "Not supplied by current ModFlow analysis response"],
              ["Volume profile", result.readings.some(x => x.poc != null) ? "POC · VAH · VAL available" : "Unavailable"],
              ["Heatmap", "Not supplied by current ModFlow analysis response"],
              ["Footprints", "Not supplied by current ModFlow analysis response"],
            ].map(([label, value]) => <div key={label} className="rounded-md bg-panel p-2.5"><div className="text-[10px] font-semibold text-ink">{label}</div><div className="mt-1 text-[10px] leading-relaxed text-ink-secondary">{value}</div></div>)}
          </div>
          <div className="space-y-2">
            {result.readings.map(reading => <div key={reading.timeframe} className="rounded-md border border-outline p-2.5">
              <div className="flex items-center justify-between"><span className="text-[10px] font-bold text-ink">{reading.timeframe.toUpperCase()}</span><span className="text-[10px] text-ink-secondary">Delta {signed(reading.delta)}</span></div>
              <div className="mt-1 grid grid-cols-3 gap-2 text-[10px]">
                <div><span className="text-ink-tertiary">POC</span><div className="font-semibold text-ink">{price(reading.poc)}</div></div>
                <div><span className="text-ink-tertiary">VAH</span><div className="font-semibold text-ink">{price(reading.vah)}</div></div>
                <div><span className="text-ink-tertiary">VAL</span><div className="font-semibold text-ink">{price(reading.val)}</div></div>
              </div>
              <div className="mt-2 flex justify-between gap-2 text-[9px] text-ink-secondary"><span>Bid pressure {reading.bidPressurePct == null ? "—" : `${reading.bidPressurePct.toFixed(1)}%`}</span><span>Ask pressure {reading.askPressurePct == null ? "—" : `${reading.askPressurePct.toFixed(1)}%`}</span></div>
            </div>)}
          </div>
          <p className="text-[10px] leading-relaxed text-ink-secondary">{analysis.orderFlow}</p>
          <p className="text-[9px] text-ink-tertiary">Source: {result.source} · Order book: {result.orderBookStatus} · Data age: {Math.round(result.dataAgeMs / 1000)}s</p>
        </section>

        <section className="freyr-panel space-y-3 p-4 sm:p-5">
          <div><SectionLabel>03 · Trade levels</SectionLabel><h2 className="mt-1 text-[14px] font-bold text-ink">Entry · Stop loss · Take profit</h2></div>
          {analysis.verdict === "NO TRADE" ? <p className="rounded-lg bg-panel p-3 text-[11px] text-ink-secondary">No entry is recommended. Wait for the stated conditions to develop.</p> : <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <div className="rounded-lg border border-outline bg-panel p-3"><div className="text-[9px] uppercase tracking-wider text-ink-tertiary">Entry zone</div><div className="mt-1 text-[13px] font-bold text-ink">{price(analysis.entryZone.low)} – {price(analysis.entryZone.high)}</div></div>
              <div className="rounded-lg border border-outline bg-panel p-3"><div className="text-[9px] uppercase tracking-wider text-ink-tertiary">Stop loss</div><div className="mt-1 text-[13px] font-bold text-bear">{price(analysis.stopLoss)}</div></div>
              <div className="rounded-lg border border-outline bg-panel p-3"><div className="text-[9px] uppercase tracking-wider text-ink-tertiary">First take profit</div><div className="mt-1 text-[13px] font-bold text-bull">{price(analysis.targets[0]?.price)}</div></div>
            </div>
            <p className="text-[11px] text-ink-secondary">{analysis.entryZone.reason}</p>
            <div className="space-y-2">{analysis.targets.map(target => <div key={target.label} className="flex items-start justify-between gap-3 rounded-md border border-outline p-2.5"><div><div className="text-[11px] font-semibold text-ink">{target.label}</div><div className="mt-0.5 text-[10px] text-ink-secondary">{target.reason}</div></div><div className="text-[12px] font-bold text-bull">{price(target.price)}</div></div>)}</div>
          </>}
        </section>

        <section className="freyr-panel space-y-3 p-4 sm:p-5">
          <div><SectionLabel>04 · Execution plan</SectionLabel><h2 className="mt-1 text-[14px] font-bold text-ink">How to approach the setup</h2></div>
          <p className="text-[11px] leading-relaxed text-ink-secondary">{analysis.executionPlan}</p>
        </section>

        <section className="freyr-panel grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
          <div><SectionLabel>05 · Invalidation</SectionLabel><p className="mt-1 text-[11px] leading-relaxed text-ink">{analysis.invalidation}</p></div>
          <div><SectionLabel>06 · Risk</SectionLabel><p className="mt-1 text-[11px] leading-relaxed text-ink">{analysis.risk}</p></div>
        </section>

        <Button size="md" variant="secondary" className="w-full" onClick={reset}><RotateCcw size={14}/> Analyze new charts</Button>
        <p className="text-center text-[9px] text-ink-tertiary">One combined chart assessment · Not a published Freyr trading signal.</p>
      </>}
    </section>
  );
}
