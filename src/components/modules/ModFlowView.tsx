"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button, ErrorBanner, Panel, PanelSkeleton } from "@/components/ui/primitives";
import type { ModFlowAnalysisMarketData } from "@/lib/modflow-client";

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
};

export function ModFlowView({ timezone }: { timezone: string }) {
  const [data, setData] = useState<ModFlowSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [indicators, setIndicators] = useState<ModFlowAnalysisMarketData["indicators"] | null>(null);
  const [indicatorError, setIndicatorError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch("/api/modflow", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "ModFlow service unavailable.");
      setData(payload);
      try {
        const indicatorResponse = await fetch("/api/modflow/analysis", { cache: "no-store" });
        const indicatorPayload = await indicatorResponse.json();
        if (!indicatorResponse.ok) throw new Error(indicatorPayload.error ?? "Indicator data unavailable.");
        setIndicators(indicatorPayload.indicators);
        setIndicatorError("");
      } catch (indicatorErr) {
        setIndicators(null);
        setIndicatorError(indicatorErr instanceof Error ? indicatorErr.message : "Indicator data unavailable.");
      }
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

  const heatmapSnapshots = indicators?.liquidity_heatmap.snapshots.slice(-5).reverse() ?? [];
  const maxHeatmapSize = Math.max(1, ...heatmapSnapshots.flatMap((snapshot) => [
    ...snapshot.bids.map((level) => level.size),
    ...snapshot.asks.map((level) => level.size),
  ]));

  if (loading) return <PanelSkeleton rows={4} />;

  return (
    <div className="space-y-4">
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
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-ink">Live order-flow indicators</h3>
                <p className="mt-1 text-[10px] text-ink-tertiary">Source-verified values only. Estimated calculations are labelled.</p>
              </div>
              <span className="text-[10px] text-ink-tertiary">{data.source}</span>
            </div>
            {indicatorError && <ErrorBanner message={indicatorError} onRetry={() => void load()} />}
            {indicators ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div className="rounded-lg bg-inset p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">VWAP</span>
                      <span className="text-[9px] uppercase tracking-wider text-amber-400">{indicators.vwap.quality}</span>
                    </div>
                    <div className="mt-2 font-mono text-xl text-ink">{indicators.vwap.value == null ? "Unavailable" : indicators.vwap.value.toFixed(2)}</div>
                    <div className="mt-1 text-[10px] text-ink-tertiary">{indicators.vwap.method} · {indicators.vwap.volume.toFixed(2)} volume</div>
                    <p className="mt-2 text-[10px] text-ink-secondary">{indicators.vwap.note}</p>
                  </div>
                  <div className="rounded-lg bg-inset p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">Price-level footprint</span>
                      <span className="text-[9px] uppercase tracking-wider text-ink-tertiary">{indicators.footprint.quality}</span>
                    </div>
                    <div className="mt-2 text-xs text-ink-secondary">{indicators.footprint.trades} classified executions · {indicators.footprint.levels.length} price levels</div>
                    <div className="mt-2 space-y-1">
                      {indicators.footprint.levels.slice(-6).reverse().map((level) => (
                        <div key={level.price} className="grid grid-cols-4 gap-2 font-mono text-[10px]">
                          <span className="text-ink">{level.price.toFixed(2)}</span>
                          <span className="text-bull">B {level.buy_volume.toFixed(2)}</span>
                          <span className="text-bear">S {level.sell_volume.toFixed(2)}</span>
                          <span className={level.delta >= 0 ? "text-bull" : "text-bear"}>Δ {level.delta.toFixed(2)}</span>
                        </div>
                      ))}
                      {!indicators.footprint.levels.length && <p className="text-[10px] text-ink-tertiary">No classified trades in the retained tape.</p>}
                    </div>
                  </div>
                  <div className="rounded-lg bg-inset p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">Historical liquidity heatmap</span>
                      <span className="text-[9px] uppercase tracking-wider text-ink-tertiary">{indicators.liquidity_heatmap.quality}</span>
                    </div>
                    <div className="mt-2 font-mono text-xl text-ink">{indicators.liquidity_heatmap.count} <span className="text-xs font-sans text-ink-secondary">snapshots</span></div>
                    <div className="mt-1 text-[10px] text-ink-tertiary">{indicators.liquidity_heatmap.retention}</div>
                    <div className="mt-2 space-y-1">
                      {heatmapSnapshots.map((snapshot) => {
                        const bid = snapshot.bids.reduce((best, level) => level.size > best.size ? level : best, { price: 0, size: 0 });
                        const ask = snapshot.asks.reduce((best, level) => level.size > best.size ? level : best, { price: 0, size: 0 });
                        return <div key={snapshot.timestamp_ms} className="grid grid-cols-[54px_1fr_1fr] items-center gap-2">
                          <span className="font-mono text-[9px] text-ink-tertiary">{new Date(snapshot.timestamp_ms).toLocaleTimeString("en-GB", { timeZone: timezone })}</span>
                          <div className="min-w-0">
                            <div className="flex justify-between gap-1 font-mono text-[9px] text-bull"><span>{bid.price.toFixed(2)}</span><span>{bid.size.toFixed(2)}</span></div>
                            <div className="mt-1 h-1.5 overflow-hidden rounded bg-bull/10"><div className="h-full rounded bg-bull" style={{ width: `${Math.max(2, bid.size / maxHeatmapSize * 100)}%` }} /></div>
                          </div>
                          <div className="min-w-0">
                            <div className="flex justify-between gap-1 font-mono text-[9px] text-bear"><span>{ask.price.toFixed(2)}</span><span>{ask.size.toFixed(2)}</span></div>
                            <div className="mt-1 h-1.5 overflow-hidden rounded bg-bear/10"><div className="h-full rounded bg-bear" style={{ width: `${Math.max(2, ask.size / maxHeatmapSize * 100)}%` }} /></div>
                          </div>
                        </div>;
                      })}
                      {!indicators.liquidity_heatmap.count && <p className="text-[10px] text-ink-tertiary">Waiting for two fresh L2 snapshots.</p>}
                    </div>
                    <div className="mt-2 text-[10px] text-ink-tertiary">Excluded stale snapshots: {indicators.liquidity_heatmap.stale_snapshots_excluded}</div>
                  </div>
                  <div className="rounded-lg bg-inset p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">Volume profile</span>
                      <span className="text-[9px] uppercase tracking-wider text-amber-400">{indicators.volume_profile.quality}</span>
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-2">
                      {[["POC", indicators.volume_profile.poc], ["VAH", indicators.volume_profile.vah], ["VAL", indicators.volume_profile.val]].map(([label, value]) => (
                        <div key={String(label)}><div className="text-[9px] text-ink-tertiary">{label}</div><div className="mt-1 font-mono text-sm text-ink">{typeof value === "number" ? value.toFixed(2) : "—"}</div></div>
                      ))}
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 text-[10px]">
                      <div><span className="text-ink-tertiary">HVN</span><div className="mt-1 font-mono text-ink">{indicators.volume_profile.hvn.slice(0, 8).map((p) => p.toFixed(2)).join(" · ") || "—"}</div></div>
                      <div><span className="text-ink-tertiary">LVN</span><div className="mt-1 font-mono text-ink">{indicators.volume_profile.lvn.slice(0, 8).map((p) => p.toFixed(2)).join(" · ") || "—"}</div></div>
                    </div>
                    <p className="mt-2 text-[10px] text-ink-secondary">{indicators.volume_profile.note}</p>
                  </div>
                </div>
              </div>
            ) : !indicatorError ? <p className="text-xs text-ink-secondary">Loading indicator data…</p> : null}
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
