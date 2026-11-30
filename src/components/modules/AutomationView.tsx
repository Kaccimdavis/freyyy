"use client";

import { ArrowRight, BrainCircuit, ShieldCheck } from "lucide-react";
import { Button, Panel } from "@/components/ui/primitives";
import type { NavTab } from "@/components/ui/primitives";

export function AutomationView({
  onNavigate,
}: {
  timezone: string;
  onNavigate: (tab: NavTab) => void;
}) {
  return (
    <div className="space-y-4">
      <Panel>
        <div className="flex items-start gap-3 p-1">
          <div className="rounded-xl border border-bull/20 bg-bull/[0.08] p-2.5">
            <BrainCircuit className="h-5 w-5 text-bull" />
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-tertiary">
              Sole trading intelligence
            </div>
            <h2 className="mt-1 text-lg font-semibold text-ink">ModFlow controls automation</h2>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-ink-secondary">
              ModFlow independently scans Gold, applies its own strategy and evidence rules,
              generates entries and trade levels, and manages invalidation, break-even,
              trailing stops, exits and milestones. Freyr does not run a second strategy engine.
            </p>
          </div>
        </div>
      </Panel>

      <div className="grid gap-3 md:grid-cols-2">
        <Panel>
          <div className="flex items-center gap-2 text-sm font-medium text-ink">
            <ShieldCheck className="h-4 w-4 text-bull" /> ModFlow-managed
          </div>
          <ul className="mt-3 space-y-2 text-xs leading-5 text-ink-secondary">
            <li>Market scanning and strategy decisions</li>
            <li>Confidence scoring, entries, stop-loss and take-profit</li>
            <li>Signal approval, invalidation and complete trade lifecycle</li>
            <li>Signal alerts and trade milestone events</li>
          </ul>
        </Panel>
        <Panel>
          <div className="text-sm font-medium text-ink">Freyr responsibilities</div>
          <ul className="mt-3 space-y-2 text-xs leading-5 text-ink-secondary">
            <li>Display authenticated ModFlow signals and history</li>
            <li>Maintain journal, performance views and user preferences</li>
            <li>Deliver browser notifications from ModFlow-authorised events</li>
            <li>Broker order execution remains disabled</li>
          </ul>
        </Panel>
      </div>

      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-medium text-ink">No Freyr-side strategy controls</div>
            <p className="mt-1 text-xs text-ink-secondary">
              Scanning cannot be toggled or overridden here. Service health and live feed status
              are shown in the ModFlow engine panel.
            </p>
          </div>
          <Button variant="secondary" onClick={() => onNavigate("modflow")}>
            View ModFlow engine <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </Panel>
    </div>
  );
}
