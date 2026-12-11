"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button, ErrorBanner, Panel, PanelSkeleton } from "@/components/ui/primitives";
import { OrderFlowToolkitPanel } from "@/components/modules/OrderFlowToolkitPanel";

type ModFlowEvent = {
  timestamp_ms: number;
  direction: "buy" | "sell";
  composite_score: number;
  action: string;
  entry_price: number;
  suggested_sl: number;
  suggested_tp: number;
  risk_reward: number;
  notes: string;
};

type ModFlowSnapshot = {
  engine: string;
  status: "LIVE";
  symbol: string;
  source: string;
  webhookConfigured: boolean;
  observedAt: string;
  dataAgeMs: number;
  activeTrade: Record<string, unknown> | null;
  signals: ModFlowEvent[];
  signalDiagnostics?: { decision_counts: Record<string, number>; last_decision: Record<string, unknown>; thresholds: Record<string, number> } | null;
  patternDiagnostics?: { candles_scanned: number; candles_with_pattern: number; candles_without_pattern: number; detector_hits: Record<string, number>; last_pattern_at_ms: number | null } | null;
  profileDiagnostics?: { session_date: string | null; derived_candles: number; quality: string; profile_levels_are_measured: boolean; coverage_start_ms?: number | null; coverage_minutes?: number } | null;
  locationMap?: {
    session_date: string; direction: string; profile_shape: string; current_price: number;
    poc: number; vah: number; val: number;
    levels: Array<{ price: number; level_type: string; direction: string; strength: number; source_dates: string[]; notes: string }>;
  } | null;
  marketDataClassification?: string | null;
};

export function ModFlowView({ timezone }: { timezone: string }) {
  const [data, setData] = useState<ModFlowSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch("/api/modflow", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "ModFlow service unavailable.");
      setData(payload);
    } catch (err) {
      setData(null);
      setError(err instanceof Error ? err.message : "ModFlow service unavailable.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  if (loading) return <PanelSkeleton rows={4} />;

  return (
    <div className="space-y-4">
      <OrderFlowToolkitPanel />
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3 p-1">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-tertiary">Sole trading intelligence</div>
            <h2 className="mt-1 text-lg font-semibold text-ink">ModFlow Engine</h2>
            <p className="mt-1 text-xs text-ink-secondary">XAUUSD · {data?.source ?? "Binance USDⓈ-M XAUUSDT"}</p>
          </div>
          <div className="flex items-center gap-3">
            <span className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${data ? "bg-bull/10 text-bull" : "bg-bear/10 text-bear"}`}>
              {data ? "LIVE" : "OFFLINE"}
            </span>
            <Button size="sm" variant="secondary" onClick={() => void load()}><RefreshCw className="h-3.5 w-3.5" /> Refresh</Button>
          </div>
        </div>
      </Panel>

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      {data && (
        <>
          <Panel>
            <div className="grid grid-cols-2 gap-3 p-1 md:grid-cols-5">
              <div><div className="text-[10px] text-ink-tertiary">Engine</div><div className="mt-1 text-sm font-medium text-ink">ModFlow</div></div>
              <div><div className="text-[10px] text-ink-tertiary">Market</div><div className="mt-1 text-sm font-medium text-ink">{data.symbol}</div></div>
              <div><div className="text-[10px] text-ink-tertiary">Data age</div><div className="mt-1 text-sm font-mono text-ink">{Math.round(data.dataAgeMs / 1000)}s</div></div>
              <div><div className="text-[10px] text-ink-tertiary">Last update</div><div className="mt-1 text-sm text-ink">{new Date(data.observedAt).toLocaleTimeString("en-GB", { timeZone: timezone })}</div></div>
              <div><div className="text-[10px] text-ink-tertiary">Signal alerts</div><div className={`mt-1 text-sm font-medium ${data.webhookConfigured ? "text-bull" : "text-amber-400"}`}>{data.webhookConfigured ? "Connected" : "Setup required"}</div></div>
            </div>
          </Panel>

          <Panel>
            <h3 className="mb-1 text-sm font-semibold text-ink">Signal-generation diagnostics</h3>
            <p className="mb-3 text-[11px] leading-relaxed text-ink-secondary">Why ModFlow accepts or rejects entry candidates. Counts reset when the engine restarts.</p>
            {data.signalDiagnostics ? (
              <>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
                  {Object.entries(data.signalDiagnostics.decision_counts ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([reason, count]) => (
                    <div key={reason} className="rounded-lg bg-inset p-3"><div className="text-[10px] text-ink-tertiary">{reason.replaceAll("_", " ")}</div><div className="mt-1 font-mono text-lg text-ink">{count}</div></div>
                  ))}
                </div>
                <div className="mt-3 space-y-1 text-[11px] text-ink-secondary">
                  <p>Last decision: <strong className="font-medium text-ink">{String(data.signalDiagnostics.last_decision?.reason ?? "No candidate evaluated yet").replaceAll("_", " ")}</strong></p>
                  {String(data.signalDiagnostics.last_decision?.reason ?? "").startsWith("level_confirmation_") && (
                    <div className="mt-2 rounded-lg border border-ink/[0.08] bg-inset p-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-tertiary">AK level decision</span>
                        <strong className={`text-xs font-semibold uppercase ${
                          String(data.signalDiagnostics.last_decision?.reason).endsWith("green") ? "text-bull" :
                          String(data.signalDiagnostics.last_decision?.reason).endsWith("veto") ? "text-bear" : "text-amber-400"
                        }`}>{String(data.signalDiagnostics.last_decision?.reason).replace("level_confirmation_", "")}</strong>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">{String(data.signalDiagnostics.last_decision?.confirmation_reason ?? "Waiting for sufficient evidence.")}</p>
                      {Boolean(data.signalDiagnostics.last_decision?.level_type) && <p className="mt-1 text-[10px] text-ink-tertiary">Mapped level: {String(data.signalDiagnostics.last_decision.level_type).replaceAll("_", " ")} · {Number(data.signalDiagnostics.last_decision?.level_price ?? 0).toFixed(2)}</p>}
                    </div>
                  )}
                  <p>Minimum R:R: <strong className="font-medium text-ink">{Number(data.signalDiagnostics.thresholds?.min_rr_ratio ?? 1.8).toFixed(1)}R</strong> · Cooldown: <strong className="font-medium text-ink">{Math.round(Number(data.signalDiagnostics.thresholds?.signal_cooldown_seconds ?? 600) / 60)} min</strong></p>
                </div>
              </>
            ) : <p className="text-sm text-ink-secondary">Diagnostics will appear when the updated ModFlow engine is deployed.</p>}
            {data.profileDiagnostics && <p className="mt-3 border-t border-ink/[0.08] pt-3 text-[11px] leading-relaxed text-ink-secondary">Volume profile: <strong className="text-ink">{data.profileDiagnostics.profile_levels_are_measured ? "Footprint-backed" : data.profileDiagnostics.quality === "unavailable" ? "Not available yet" : "Derived / mixed"}</strong>{data.profileDiagnostics.coverage_minutes ? ` · ${data.profileDiagnostics.coverage_minutes.toLocaleString("en-US")}m developing session coverage` : ""}{data.profileDiagnostics.derived_candles > 0 ? ` · ${data.profileDiagnostics.derived_candles.toLocaleString("en-US")} candles lacked footprint data` : data.profileDiagnostics.quality !== "unavailable" ? " · no missing-footprint candles in the latest profile" : ""}. Profile levels built from candle-range estimates must not be mistaken for measured traded volume at price.</p>}
            {data.marketDataClassification && <p className="mt-3 border-t border-ink/[0.08] pt-3 text-[10px] leading-relaxed text-ink-tertiary">Data note: {data.marketDataClassification}</p>}
          </Panel>

          {data.locationMap && (
            <Panel>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-ink">Auction location map</h3>
                  <p className="mt-1 text-[11px] text-ink-secondary">{data.locationMap.session_date} · {data.locationMap.direction.replaceAll("_", " ")} bias · {data.locationMap.profile_shape.replaceAll("_", " ")}</p>
                </div>
                <span className="rounded-full bg-inset px-2.5 py-1 text-[10px] font-semibold text-ink-secondary">
                  {data.profileDiagnostics?.profile_levels_are_measured ? "FOOTPRINT-BACKED" : "PROVISIONAL PROFILE"}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  ["VAH", data.locationMap.vah],
                  ["POC", data.locationMap.poc],
                  ["VAL", data.locationMap.val],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded-lg bg-inset p-3">
                    <div className="text-[10px] text-ink-tertiary">{label}</div>
                    <div className="mt-1 font-mono text-sm text-ink">{Number(value).toFixed(2)}</div>
                  </div>
                ))}
              </div>
              <div className="mt-3 space-y-2">
                {data.locationMap.levels.slice(0, 10).map((level, index) => (
                  <div key={`${level.level_type}-${level.price}-${index}`} className="flex items-center justify-between gap-3 border-t border-ink/[0.08] pt-2">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-ink">{level.level_type.replaceAll("_", " ").toUpperCase()}</div>
                      <div className="truncate text-[10px] text-ink-tertiary">{level.notes}</div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-mono text-xs text-ink">{level.price.toFixed(2)}</div>
                      <div className="text-[10px] text-ink-secondary">{level.direction.toUpperCase()} · {level.strength.toFixed(0)}%</div>
                    </div>
                  </div>
                ))}
              </div>
              <p className="mt-3 border-t border-ink/[0.08] pt-3 text-[10px] leading-relaxed text-ink-tertiary">
                Current price: {data.locationMap.current_price.toFixed(2)}. Levels are references, not entries. ModFlow still requires live flow confirmation and risk validation.
              </p>
            </Panel>
          )}

          <Panel>
            <h3 className="mb-3 text-sm font-semibold text-ink">Detector activity</h3>
            {data.patternDiagnostics ? (
              <>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                  {[["M1 candles scanned", data.patternDiagnostics.candles_scanned], ["Candles with patterns", data.patternDiagnostics.candles_with_pattern], ["No pattern", data.patternDiagnostics.candles_without_pattern], ["Pattern hits", Object.values(data.patternDiagnostics.detector_hits ?? {}).reduce((sum, value) => sum + value, 0)]].map(([label, value]) => <div key={String(label)} className="rounded-lg bg-inset p-3"><div className="text-[10px] text-ink-tertiary">{label}</div><div className="mt-1 font-mono text-lg text-ink">{Number(value).toLocaleString("en-US")}</div></div>)}
                </div>
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-[11px] text-ink-secondary">
                  {Object.entries(data.patternDiagnostics.detector_hits ?? {}).map(([name, count]) => <span key={name}>{name}: <strong className="text-ink">{count}</strong></span>)}
                </div>
              </>
            ) : <p className="text-sm text-ink-secondary">Detector counts will appear after the updated engine is deployed.</p>}
          </Panel>

          <Panel>
            <h3 className="mb-3 text-sm font-semibold text-ink">ModFlow trade lifecycle</h3>
            {data.activeTrade ? (
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {[
                  ["Phase", String(data.activeTrade.phase ?? "—")],
                  ["Direction", String(data.activeTrade.direction ?? "—")],
                  ["Entry", Number(data.activeTrade.entry_price ?? 0).toFixed(2)],
                  ["Managed stop", Number(data.activeTrade.stop_loss ?? 0).toFixed(2)],
                  ["Target", Number(data.activeTrade.take_profit ?? 0).toFixed(2)],
                  ["R:R", Number(data.activeTrade.rr_ratio ?? 0).toFixed(2)],
                ].map(([label, value]) => <div key={label}><div className="text-[10px] text-ink-tertiary">{label}</div><div className="mt-1 text-sm font-mono text-ink">{value}</div></div>)}
              </div>
            ) : <p className="text-sm text-ink-secondary">No active ModFlow trade. The engine continues scanning for qualified setups.</p>}
          </Panel>

          <Panel>
            <h3 className="mb-3 text-sm font-semibold text-ink">Recent ModFlow decisions</h3>
            {data.signals.length ? (
              <div className="space-y-2">
                {[...data.signals].reverse().slice(0, 12).map((event, index) => (
                  <div key={`${event.timestamp_ms}-${event.action}-${index}`} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-inset p-3">
                    <div>
                      <div className="text-xs font-semibold text-ink">{event.action.replaceAll("_", " ").toUpperCase()} · {event.direction.toUpperCase()}</div>
                      <div className="mt-1 text-[11px] text-ink-secondary">{event.notes}</div>
                    </div>
                    <div className="text-right font-mono text-[11px] text-ink-secondary">
                      <div>{event.composite_score.toFixed(0)}%</div>
                      <div>{new Date(event.timestamp_ms).toLocaleTimeString("en-GB", { timeZone: timezone })}</div>
                    </div>
                  </div>
                ))}
              </div>
            ) : <p className="text-sm text-ink-secondary">No ModFlow decisions recorded yet.</p>}
          </Panel>
        </>
      )}
    </div>
  );
}
