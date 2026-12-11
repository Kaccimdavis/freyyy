"use client";

import { useState } from "react";
import { Activity, LoaderCircle, RotateCcw } from "lucide-react";
import { Button, ErrorBanner, SectionLabel } from "@/components/ui/primitives";

type Level = { price: number; level_type: string; direction: string; strength: number; source_dates: string[]; notes: string };
type Result = {
  engine: string; symbol: string; source: string; dataAgeMs: number; observedAt: number;
  decision: "ACTIVE_TRADE" | "CONFIRM" | "WAIT" | "VETO" | "NO_SETUP";
  decisionReason: string; lastDecision: Record<string, unknown>; decisionCounts: Record<string, number>;
  thresholds: Record<string, number>;
  locationMap: null | { session_date: string; direction: string; profile_shape: string; current_price: number; poc: number; vah: number; val: number; levels: Level[] };
  activeTrade: Record<string, unknown> | null; confirmedSignal: Record<string, unknown> | null;
  marketDataClassification: string | null; generatedAt: string;
};

const verdictLabel: Record<Result["decision"], string> = {
  ACTIVE_TRADE: "ACTIVE TRADE", CONFIRM: "CONFIRM", WAIT: "WAIT", VETO: "VETO", NO_SETUP: "NO SETUP",
};

export function ScreenshotAnalyzePanel() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");

  async function analyze() {
    if (busy) return;
    setBusy(true); setError(""); setResult(null);
    try {
      const response = await fetch("/api/analyst/decision", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "ModFlow analysis is unavailable.");
      setResult(data as Result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "ModFlow analysis is unavailable.");
    } finally {
      setBusy(false);
    }
  }

  const location = result?.locationMap;
  const decisionColor = result?.decision === "CONFIRM" || result?.decision === "ACTIVE_TRADE"
    ? "text-bull" : result?.decision === "VETO" ? "text-bear" : "text-ink";

  return (
    <section className="space-y-4" aria-label="Unified ModFlow analysis">
      <header className="space-y-1">
        <SectionLabel>FREYR · MODFLOW INTELLIGENCE</SectionLabel>
        <h1 className="text-xl font-bold tracking-tight text-ink">Market Analysis</h1>
        <p className="text-[12px] leading-relaxed text-ink-secondary">
          Analyze requests the same live decision state used by automatic signal generation. No separate Freyr strategy or forced trade verdict.
        </p>
      </header>

      <section className="freyr-panel space-y-3 p-4">
        <div className="flex items-center justify-between gap-3">
          <div><div className="text-[10px] uppercase tracking-wider text-ink-tertiary">Instrument</div><div className="mt-1 text-lg font-bold text-ink">XAUUSD · Gold</div></div>
          <span className="rounded-full border border-outline px-3 py-1.5 text-[10px] font-bold text-ink-secondary">LIVE MODFLOW</span>
        </div>
        {error && <ErrorBanner message={error} />}
        <Button size="md" variant="primary" className="w-full" disabled={busy} onClick={() => void analyze()}>
          {busy ? <><LoaderCircle size={15} className="animate-spin" /> Reading live decision…</> : "Analyze XAUUSD"}
        </Button>
      </section>

      {result && <>
        <section className="freyr-panel space-y-3 p-4">
          <SectionLabel>01 · Engine decision</SectionLabel>
          <div className={`text-2xl font-extrabold tracking-tight ${decisionColor}`}>{verdictLabel[result.decision]}</div>
          <p className="text-[12px] leading-relaxed text-ink-secondary">{result.decisionReason}</p>
          <div className="grid grid-cols-2 gap-2 text-[10px]">
            <div className="rounded-md bg-inset p-2"><div className="text-ink-tertiary">Source</div><div className="mt-1 font-semibold text-ink">{result.source}</div></div>
            <div className="rounded-md bg-inset p-2"><div className="text-ink-tertiary">Feed age</div><div className="mt-1 font-semibold text-ink">{Math.max(0, Math.round(result.dataAgeMs / 1000))}s</div></div>
          </div>
        </section>

        <section className="freyr-panel space-y-3 p-4">
          <SectionLabel>02 · Where to look</SectionLabel>
          {location ? <>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="rounded-md bg-inset p-2"><div className="text-ink-tertiary">Current price</div><strong className="text-ink">{location.current_price.toFixed(2)}</strong></div>
              <div className="rounded-md bg-inset p-2"><div className="text-ink-tertiary">Profile shape</div><strong className="text-ink">{location.profile_shape}</strong></div>
              <div className="rounded-md bg-inset p-2"><div className="text-ink-tertiary">POC</div><strong className="text-ink">{location.poc.toFixed(2)}</strong></div>
              <div className="rounded-md bg-inset p-2"><div className="text-ink-tertiary">VAH / VAL</div><strong className="text-ink">{location.vah.toFixed(2)} / {location.val.toFixed(2)}</strong></div>
            </div>
            <div className="space-y-2">
              {location.levels.length ? location.levels.map((level, i) => <div key={`${level.level_type}-${level.price}-${i}`} className="rounded-md border border-outline p-3">
                <div className="flex justify-between gap-2 text-[11px]"><strong className="text-ink">{level.level_type.replaceAll("_", " ")}</strong><strong className="font-mono text-ink">{level.price.toFixed(2)}</strong></div>
                <p className="mt-1 text-[10px] text-ink-secondary">{level.direction} · strength {level.strength.toFixed(0)} · {level.notes}</p>
              </div>) : <p className="text-[11px] text-ink-secondary">No qualified levels are currently mapped. The engine will not invent a location.</p>}
            </div>
          </> : <p className="text-[11px] text-ink-secondary">The engine has not established a qualified location map yet.</p>}
        </section>

        <section className="freyr-panel space-y-3 p-4">
          <SectionLabel>03 · What to look for</SectionLabel>
          <div className="flex items-center gap-2 text-[11px] font-semibold text-ink"><Activity size={14}/> Live engine evidence and rejection diagnostics</div>
          <p className="text-[11px] leading-relaxed text-ink-secondary">
            {typeof result.lastDecision.signal_type === "string" ? `Latest candidate: ${result.lastDecision.signal_type}. ` : ""}
            {typeof result.lastDecision.level_price === "number" ? `Level: ${result.lastDecision.level_price.toFixed(2)}. ` : ""}
            {typeof result.lastDecision.confirmation_reason === "string" ? result.lastDecision.confirmation_reason : "No recent candidate has reached the confirmation stage. The engine continues monitoring its mapped levels."}
          </p>
          <div className="space-y-1">
            {Object.entries(result.decisionCounts).slice(-8).map(([reason, count]) => <div key={reason} className="flex justify-between gap-3 text-[10px]"><span className="text-ink-secondary">{reason.replaceAll("_", " ")}</span><strong className="text-ink">{count}</strong></div>)}
          </div>
        </section>

        <section className="freyr-panel space-y-2 p-4">
          <SectionLabel>04 · Confirmation</SectionLabel>
          <div className={`text-lg font-extrabold ${decisionColor}`}>{verdictLabel[result.decision]}</div>
          <p className="text-[11px] leading-relaxed text-ink-secondary">
            {result.decision === "CONFIRM" ? "ModFlow has an eligible confirmed entry event. The normal publication pipeline and risk checks still govern delivery." :
             result.decision === "ACTIVE_TRADE" ? "A trade is already active. The one-active-trade rule prevents a second entry." :
             result.decision === "VETO" ? "The latest candidate was rejected by contradictory confirmation evidence." :
             result.decision === "WAIT" ? "The candidate is not confirmed yet. No entry should be published while the engine waits." :
             "No eligible entry candidate is currently recorded. No trade is recommended; monitoring continues."}
          </p>
          {result.thresholds.min_composite_score !== undefined && <p className="text-[9px] text-ink-tertiary">Engine minimum score {result.thresholds.min_composite_score} · cooldown {result.thresholds.signal_cooldown_seconds}s · minimum RR {result.thresholds.min_rr_ratio}R</p>}
        </section>
        <div className="text-[9px] leading-relaxed text-ink-tertiary">{result.marketDataClassification ?? "Live market-data assessment."} · Updated {new Date(result.generatedAt).toLocaleString()}</div>
        <Button size="md" variant="secondary" className="w-full" onClick={() => { setResult(null); setError(""); }}><RotateCcw size={14}/> Analyze again</Button>
      </>}
    </section>
  );
}
