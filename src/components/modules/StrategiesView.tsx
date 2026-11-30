"use client";

import { Panel, type NavTab } from "@/components/ui/primitives";

export function StrategiesView(_props: {
  onBacktestStrategy: (strategyId: number, symbol: string) => void;
  onNavigate?: (tab: NavTab) => void;
}) {
  return (
    <div className="space-y-4">
      <Panel>
        <div className="space-y-2 p-1">
          <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-tertiary">Trading intelligence</div>
          <h2 className="text-lg font-semibold text-ink">Strategies are managed by ModFlow</h2>
          <p className="max-w-2xl text-sm leading-6 text-ink-secondary">
            Freyr no longer creates, edits, scores, or activates trading strategies. ModFlow is the sole strategy engine and owns every market decision.
          </p>
        </div>
      </Panel>
    </div>
  );
}
