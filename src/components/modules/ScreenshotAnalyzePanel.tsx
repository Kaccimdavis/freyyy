"use client";

import { useMemo, useState } from "react";
import { LoaderCircle, RotateCcw, TrendingUp, TrendingDown, Minus, Activity } from "lucide-react";
import { Button, ErrorBanner, SectionLabel } from "@/components/ui/primitives";

const TIMEFRAMES = ["1d", "4h", "1h", "15m"] as const;
type Reading = {
  timeframe: string; bars: number; currentPrice: number; bias: string; structure: string;
  structureBias: string; delta: number | null; poc: number | null; vah: number | null; val: number | null;
  bidPressurePct: number | null; askPressurePct: number | null; hasAggressorVolume: boolean; validationNotes: string[];
  levels: Array<{ label: string; kind: string; price: number; side: string; swept: boolean }>;
  events: Array<{ type: string; direction: string; price: number; detail: string }>;
  flowEvents: Array<{ time: number; type: string; side: string; price: number; detail: string }>;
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
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BatchResult | null>(null);
  const [error, setError] = useState("");

  async function analyzeAll() {
    if (busy) return;
    setBusy(true); setError(""); setResult(null);
    try {
      const response = await fetch("/api/analyst/screenshot/batch", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ symbol: "XAUUSD" }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Combined chart analysis failed.");
      setResult(data as BatchResult);
    } catch (e) { setError(e instanceof Error ? e.message : "Combined chart analysis failed."); }
    finally { setBusy(false); }
  }

  function reset() {
    setResult(null); setError("");
  }

  const analysis = result?.analysis;
  const verdictClass = analysis?.verdict === "BULLISH" ? "text-bull" : analysis?.verdict === "BEARISH" ? "text-bear" : "text-ink";
  const strongestFlow = useMemo(() => result?.readings.length ? [...result.readings].sort((a, b) => flowScore(b) - flowScore(a))[0] : null, [result]);
  return (
    <section className="space-y-4" aria-label="Chart analysis">
      <header className="space-y-1">
        <SectionLabel>FREYR · MARKET INTELLIGENCE</SectionLabel>
        <h1 className="text-xl font-bold tracking-tight text-ink">Chart Analysis</h1>
        <p className="text-[12px] leading-relaxed text-ink-secondary">Freyr calculates structure, liquidity, volume and order flow directly from verified market data — no screenshots, AI interpretation or API credits.</p>
      </header>

      <section className="freyr-panel space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-tertiary">Instrument</div>
            <div className="mt-1 text-lg font-bold text-ink">XAUUSD · Gold</div>
          </div>
          <span className="rounded-full border border-outline px-3 py-1.5 text-[10px] font-bold tracking-wide text-ink-secondary">LIVE MODFLOW DATA</span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {TIMEFRAMES.map((timeframe, index) => <div key={timeframe} className="rounded-lg border border-outline bg-inset p-3">
            <div className="text-[9px] font-semibold uppercase tracking-wider text-ink-tertiary">Timeframe {index + 1}</div>
            <div className="mt-1 text-lg font-bold text-ink">{timeframe.toUpperCase()}</div>
            <div className="mt-1 text-[9px] text-ink-secondary">Completed candles</div>
          </div>)}
        </div>
        <p className="text-[10px] leading-relaxed text-ink-secondary">No screenshots required. Freyr retrieves verified XAUUSD candles and live order-book data, then calculates the four timeframes automatically.</p>
        {error && <ErrorBanner message={error} />}
        <Button size="md" variant="primary" className="w-full" disabled={busy} onClick={() => void analyzeAll()}>
          {busy ? <><LoaderCircle size={15} className="animate-spin" /> Analyzing live market data…</> : "Analyze XAUUSD"}
        </Button>
      </section>

      <aside className="rounded-lg border border-outline bg-panel/60 p-3">
        <div className="text-[10px] font-bold uppercase tracking-wider text-ink-secondary">Analysis tip</div>
        <p className="mt-1 text-[11px] leading-relaxed text-ink">Freyr reads 1D for the overall directional bias, 4H for major structure and liquidity, 1H for setup development, and 15M for entry confirmation. A trade is rejected if live order flow, Delta Flip, absorption, or risk geometry does not confirm.</p>
      </aside>

      {analysis && result && <>
        <section className="freyr-panel space-y-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <SectionLabel>Higher timeframe alignment status</SectionLabel>
              <div className={`mt-1 text-2xl font-extrabold tracking-tight ${verdictClass}`}>{analysis.verdict === "BULLISH" ? "BULLISH ALIGNMENT" : analysis.verdict === "BEARISH" ? "BEARISH ALIGNMENT" : "NO ALIGNMENT"}</div>
              <p className="mt-1 max-w-[52ch] text-[11px] leading-relaxed text-ink-secondary">{analysis.thesis}</p>
            </div>
            <div className="rounded-lg border border-outline bg-inset px-3 py-2 text-center">
              <div className="text-[9px] font-semibold uppercase tracking-wider text-ink-tertiary">Confluence</div>
              <div className="text-2xl font-black text-ink">{gradeFor(analysis)}</div>
              <div className="text-[10px] text-ink-secondary">{analysis.confidence}% score</div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {["1d", "4h"].map(frame => {
              const item = analysis.timeframeAnalysis.find(x => x.timeframe.toLowerCase() === frame);
              const aligned = item?.bias.toUpperCase().includes(analysis.verdict === "BULLISH" ? "BULL" : "BEAR");
              return <div key={frame} className="rounded-lg border border-outline bg-panel/50 p-3">
                <div className="text-[9px] font-semibold uppercase tracking-wider text-ink-tertiary">{frame} alignment</div>
                <div className={`mt-1 text-[12px] font-bold ${item ? (aligned ? "text-bull" : "text-bear") : "text-ink-secondary"}`}>{item ? item.bias : "Not available"}</div>
              </div>;
            })}
          </div>
          {analysis.verdict === "NO TRADE" && analysis.noTradeReason && <div className="rounded-md border border-outline p-3 text-[11px] text-ink-secondary">{analysis.noTradeReason}</div>}
        </section>

        <section className="freyr-panel space-y-3 p-4 sm:p-5">
          <div><SectionLabel>02 · Top-down by timeframe</SectionLabel><h2 className="mt-1 text-[14px] font-bold text-ink">Directional read, highest to lowest</h2></div><h2 className="mt-1 text-[14px] font-bold text-ink">What each timeframe is showing</h2></div>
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
          <div><SectionLabel>03 · Order-flow engine readings</SectionLabel><h2 className="mt-1 text-[14px] font-bold text-ink">Order-flow evidence</h2></div>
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
              <div className="mt-2 flex flex-wrap gap-1.5 text-[8px] font-bold tracking-wide">
                <span className="rounded border border-outline px-2 py-1 text-ink-secondary">{reading.hasAggressorVolume ? "AGGRESSOR TAPE VERIFIED" : "DELTA ESTIMATED"}</span>
                <span className="rounded border border-outline px-2 py-1 text-ink-secondary">{reading.flowEvents.some(event => event.type === "DELTA_FLIP" && event.side === analysis.verdict) ? "DELTA FLIP CONFIRMED" : "NO MATCHING DELTA FLIP"}</span>
                <span className="rounded border border-outline px-2 py-1 text-ink-secondary">{reading.flowEvents.some(event => event.type === "ABSORPTION" && event.side === analysis.verdict) ? "ABSORPTION PATTERN CONFIRMED" : "NO MATCHING ABSORPTION PATTERN"}</span>
              </div>
            </div>)}
          </div>
          <p className="text-[10px] leading-relaxed text-ink-secondary">{analysis.orderFlow}</p>
          <p className="text-[9px] text-ink-tertiary">Source: {result.source} · Order book: {result.orderBookStatus} · Data age: {Math.round(result.dataAgeMs / 1000)}s</p>
        </section>

        <section className="freyr-panel space-y-3 p-4 sm:p-5">
          <div><SectionLabel>04 · Trade levels</SectionLabel><h2 className="mt-1 text-[14px] font-bold text-ink">Conditional BUY and SELL scenarios</h2></div>
          <div className="grid grid-cols-2 gap-2">
            {(["BUY", "SELL"] as const).map(side => {
              const active = analysis.verdict === (side === "BUY" ? "BULLISH" : "BEARISH");
              return <div key={side} className={`min-w-0 rounded-2xl border p-3 ${side === "BUY" ? "border-bull/40" : "border-bear/40"}`}>
                <div className={`text-[12px] font-bold tracking-wider ${side === "BUY" ? "text-bull" : "text-bear"}`}>{side}</div>
                {active && analysis.verdict !== "NO TRADE" ? <div className="mt-3 space-y-3">
                  <div><div className="text-[9px] uppercase tracking-wider text-ink-tertiary">Entry</div><div className="mt-1 break-words text-[13px] font-bold text-ink">{price(analysis.entryZone.low)} – {price(analysis.entryZone.high)}</div></div>
                  <div><div className="text-[9px] uppercase tracking-wider text-ink-tertiary">Stop loss</div><div className="mt-1 text-[13px] font-bold text-bear">{price(analysis.stopLoss)}</div></div>
                  <div><div className="text-[9px] uppercase tracking-wider text-ink-tertiary">Take profit</div><div className="mt-1 text-[13px] font-bold text-bull">{price(analysis.targets[0]?.price)}</div></div>
                  <p className="text-[10px] leading-relaxed text-ink-secondary">{analysis.entryZone.reason}</p>
                </div> : <div className="mt-3 space-y-2">
                  <div className="text-[11px] font-semibold text-ink-secondary">No validated {side.toLowerCase()} setup</div>
                  <div className="text-[10px] leading-relaxed text-ink-tertiary">Entry —</div>
                  <div className="text-[10px] leading-relaxed text-ink-tertiary">SL —</div>
                  <div className="text-[10px] leading-relaxed text-ink-tertiary">TP —</div>
                  <p className="text-[10px] leading-relaxed text-ink-secondary">Wait for independent {side.toLowerCase()} confirmation before assigning levels.</p>
                </div>}
              </div>;
            })}
          </div>
          {analysis.targets.length > 1 && analysis.verdict !== "NO TRADE" && <div className="space-y-2">
            {analysis.targets.slice(1).map(target => <div key={target.label} className="flex items-start justify-between gap-3 rounded-md border border-outline p-2.5"><span className="text-[11px] font-semibold text-ink">{target.label}</span><span className="text-[12px] font-bold text-bull">{price(target.price)}</span></div>)}
          </div>}
        </section>

        <section className="freyr-panel grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
          <div><SectionLabel>05 · Invalidation</SectionLabel><p className="mt-1 text-[11px] leading-relaxed text-ink">{analysis.invalidation}</p></div>
          <div><SectionLabel>06 · Risk</SectionLabel><p className="mt-1 text-[11px] leading-relaxed text-ink">{analysis.risk}</p></div>
        </section>

        <Button size="md" variant="secondary" className="w-full" onClick={reset}><RotateCcw size={14}/> Analyze new charts</Button>
        <p className="text-center text-[9px] text-ink-tertiary">Deterministic market-data assessment · Not a published Freyr trading signal.</p>
      </>}
    </section>
  );
}
