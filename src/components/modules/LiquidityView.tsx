"use client";

import { Panel } from "@/components/ui/primitives";

export function LiquidityView(_props: { timezone: string }) {
  return (
    <div className="space-y-4">
      <Panel>
        <div className="space-y-2 p-1">
          <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-tertiary">Market structure</div>
          <h2 className="text-lg font-semibold text-ink">Liquidity analysis moved to ModFlow</h2>
          <p className="max-w-2xl text-sm leading-6 text-ink-secondary">
            Freyr no longer calculates liquidity sweeps, BOS/CHoCH, order blocks, fair value gaps, or structure-based trade decisions. ModFlow owns this analysis and its signal decisions.
          </p>
        </div>
      </Panel>
    </div>
  );
}
