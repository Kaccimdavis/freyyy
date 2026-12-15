"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button, ErrorBanner, Panel, PanelSkeleton } from "@/components/ui/primitives";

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
  alerts: ModFlowEvent[];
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
            <h3 className="mb-1 text-sm font-semibold text-ink">Market alerts · not trade signals</h3>
            <p className="mb-3 text-[11px] text-ink-tertiary">Informational order-flow events. These never publish, activate, or close a trade.</p>
            {data.alerts?.length ? (
              <div className="space-y-2">
                {[...data.alerts].reverse().slice(0, 8).map((event, index) => (
                  <div key={`alert-${event.timestamp_ms}-${event.action}-${index}`} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-inset p-3">
                    <div>
                      <div className="text-xs font-semibold text-ink">{event.action.replaceAll("_", " ").toUpperCase()} · {event.direction.toUpperCase()}</div>
                      <div className="mt-1 text-[11px] text-ink-secondary">{event.notes}</div>
                    </div>
                    <div className="text-right font-mono text-[11px] text-ink-secondary">
                      <div>{new Date(event.timestamp_ms).toLocaleTimeString("en-GB", { timeZone: timezone })}</div>
                    </div>
                  </div>
                ))}
              </div>
            ) : <p className="text-sm text-ink-secondary">No recent informational alerts.</p>}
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
