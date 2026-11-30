"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { History, RefreshCw } from "lucide-react";
import { ScreenshotAnalyzePanel } from "@/components/modules/ScreenshotAnalyzePanel";
import { Button, EmptyState, ErrorBanner, PageHero, PanelSkeleton, type NavTab } from "@/components/ui/primitives";

type ArchiveRow = {
  id: number;
  symbol: string;
  timeframes: string[];
  direction: string;
  setupState: string;
  confidenceScore: number;
  createdAt: string;
};

type ArchiveRecord = ArchiveRow & {
  currentPrice: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  riskReward: number;
  setupExplanation: string;
  supportingEvidence: string[];
  dataSource: string;
};

export function AiAnalystView({
  timezone,
  navigation,
}: {
  timezone: string;
  onNavigate: (tab: NavTab) => void;
  navigation?: ReactNode;
}) {
  const [history, setHistory] = useState<ArchiveRow[]>([]);
  const [selected, setSelected] = useState<ArchiveRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/analyst?current=0&historyLimit=60", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Unable to load analysis history.");
      setHistory(data.history ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load analysis history.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const openRecord = async (id: number) => {
    setError("");
    try {
      const response = await fetch(`/api/analyst/${id}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Unable to open archived record.");
      setSelected(data.analysis);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to open archived record.");
    }
  };

  if (loading) return <PanelSkeleton rows={5} />;

  return (
    <div className="space-y-4">
      <ScreenshotAnalyzePanel />
      {navigation}
      <PageHero
        title="Analysis archive"
        description="Review up to four XAUUSD chart timeframes with Freyr’s internal ModFlow and Liquidity engines. Published trading signals remain exclusively controlled by hosted ModFlow."
        icon={<History className="h-5 w-5" />}
        actions={<Button size="sm" variant="secondary" onClick={() => void load()}><RefreshCw className="h-3.5 w-3.5" /> Refresh</Button>}
      />
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {selected ? (
        <div className="rounded-xl border border-ink/[0.08] bg-panel p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="font-semibold text-ink">{selected.symbol} · Archived analysis</div>
            <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>Back</Button>
          </div>
          <p className="text-sm text-ink-secondary">{selected.setupExplanation}</p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              ["Direction", selected.direction],
              ["Confidence", `${selected.confidenceScore}%`],
              ["Entry", selected.entryPrice],
              ["Stop loss", selected.stopLoss],
              ["Take profit", selected.takeProfit],
              ["Risk/reward", `${selected.riskReward.toFixed(2)}R`],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg bg-inset p-3">
                <div className="text-[10px] uppercase tracking-wider text-ink-tertiary">{label}</div>
                <div className="mt-1 text-sm font-mono text-ink">{value}</div>
              </div>
            ))}
          </div>
          <div className="text-xs text-ink-tertiary">Archived {new Date(selected.createdAt).toLocaleString("en-GB", { timeZone: timezone })} · {selected.dataSource}</div>
        </div>
      ) : history.length ? (
        <div className="overflow-hidden rounded-xl border border-ink/[0.08]">
          {history.map((row) => (
            <button key={row.id} onClick={() => void openRecord(row.id)} className="flex w-full items-center justify-between gap-3 border-b border-ink/[0.06] p-4 text-left last:border-0 hover:bg-inset">
              <div>
                <div className="text-sm font-medium text-ink">{row.symbol} · {row.direction}</div>
                <div className="mt-1 text-xs text-ink-tertiary">{row.timeframes.join(" / ")} · {new Date(row.createdAt).toLocaleString("en-GB", { timeZone: timezone })}</div>
              </div>
              <div className="text-right">
                <div className="text-sm font-mono text-ink">{row.confidenceScore}%</div>
                <div className="text-[10px] text-ink-tertiary">{row.setupState}</div>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <EmptyState title="No archived analyses" description="Upload XAUUSD screenshots above to create a saved chart review." />
      )}
    </div>
  );
}
