"use client";

import { useEffect, useState } from "react";
import { Panel } from "@/components/ui/primitives";

interface BacktestRun {
  id: number;
  strategyName: string;
  symbol: string;
  timeframe: string;
  startDate: string;
  endDate: string;
  totalTrades: number;
  winRate: number;
  profitFactor: number;
  netProfit: number;
  maxDrawdownPct: number;
  createdAt: string;
}

export function BacktestingView({
  initialStrategyId: _initialStrategyId,
  initialSymbol: _initialSymbol,
  timezone,
}: {
  initialStrategyId: number | null;
  initialSymbol?: string;
  timezone: string;
}) {
  const [runs, setRuns] = useState<BacktestRun[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/backtest", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "Unable to load archived backtests.");
        if (active) setRuns(data.runs ?? []);
      })
      .catch((err) => { if (active) setError(err instanceof Error ? err.message : "Unable to load archived backtests."); });
    return () => { active = false; };
  }, []);

  return (
    <div className="space-y-4">
      <Panel>
        <div className="space-y-2 p-1">
          <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-tertiary">Research archive</div>
          <h2 className="text-lg font-semibold text-ink">Historical backtests</h2>
          <p className="text-sm leading-6 text-ink-secondary">
            Freyr's independent strategy backtester has been retired. New strategy research and testing belong to ModFlow.
          </p>
        </div>
      </Panel>
      {error && <p className="text-sm text-bear">{error}</p>}
      {runs.length ? (
        <div className="overflow-hidden rounded-xl border border-ink/[0.08]">
          {runs.map((run) => (
            <div key={run.id} className="grid grid-cols-2 gap-3 border-b border-ink/[0.06] p-4 last:border-0 md:grid-cols-5">
              <div className="col-span-2">
                <div className="text-sm font-medium text-ink">{run.strategyName}</div>
                <div className="mt-1 text-xs text-ink-tertiary">{run.symbol} · {run.timeframe.toUpperCase()} · {run.startDate} – {run.endDate}</div>
                <div className="mt-1 text-[10px] text-ink-tertiary">{new Date(run.createdAt).toLocaleString("en-GB", { timeZone: timezone })}</div>
              </div>
              <div><div className="text-[10px] text-ink-tertiary">Trades</div><div className="text-sm font-mono text-ink">{run.totalTrades}</div></div>
              <div><div className="text-[10px] text-ink-tertiary">Win rate</div><div className="text-sm font-mono text-ink">{run.winRate.toFixed(1)}%</div></div>
              <div><div className="text-[10px] text-ink-tertiary">Profit factor / DD</div><div className="text-sm font-mono text-ink">{run.profitFactor.toFixed(2)} / {run.maxDrawdownPct.toFixed(1)}%</div></div>
            </div>
          ))}
        </div>
      ) : !error ? (
        <Panel><p className="text-sm text-ink-secondary">No historical backtests saved.</p></Panel>
      ) : null}
    </div>
  );
}
