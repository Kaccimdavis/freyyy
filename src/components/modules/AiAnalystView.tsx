"use client";

import { useCallback, useState, type ReactNode } from "react";
import { ChevronDown, History, RefreshCw } from "lucide-react";
import { ScreenshotAnalyzePanel } from "@/components/modules/ScreenshotAnalyzePanel";
import { Button, EmptyState, ErrorBanner, type NavTab, PanelSkeleton } from "@/components/ui/primitives";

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
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [history, setHistory] = useState<ArchiveRow[]>([]);
  const [selected, setSelected] = useState<ArchiveRecord | null>(null);
  const [loading, setLoading] = useState(false);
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

  async function toggleArchive() {
    const next = !archiveOpen;
    setArchiveOpen(next);
    if (next && history.length === 0) await load();
  }

  async function openRecord(id: number) {
    setError("");
    try {
      const response = await fetch(`/api/analyst/${id}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Unable to open archived analysis.");
      setSelected(data.analysis);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to open archived analysis.");
    }
  }

  return (
    <div className="space-y-4">
      <ScreenshotAnalyzePanel onSaved={() => void load()} />
      <button
        type="button"
        aria-expanded={archiveOpen}
        onClick={() => void toggleArchive()}
        className="freyr-panel flex w-full items-center justify-between gap-3 p-3.5 text-left transition-colors hover:bg-panel"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg border border-outline bg-inset text-ink-secondary"><History size={16} /></span>
          <span className="min-w-0">
            <span className="block text-[12px] font-semibold text-ink">Past analyzed charts</span>
            <span className="block text-[10px] text-ink-tertiary">Open your saved chart analyses</span>
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2 text-[10px] text-ink-secondary">
          {history.length > 0 && <span>{history.length}</span>}
          <ChevronDown size={15} className={archiveOpen ? "rotate-180 transition-transform" : "transition-transform"} />
        </span>
      </button>

      {archiveOpen && (
        <section className="freyr-panel space-y-3 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[11px] font-semibold text-ink">Analysis archive</div>
            <Button size="sm" variant="secondary" disabled={loading} onClick={() => void load()}>
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh
            </Button>
          </div>
          {error && <ErrorBanner message={error} />}
          {loading ? <PanelSkeleton rows={3} /> : selected ? (
            <div className="space-y-3 rounded-lg border border-outline bg-panel/50 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[12px] font-semibold text-ink">{selected.symbol} · {selected.direction}</div>
                <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>Back to list</Button>
              </div>
              <p className="text-[11px] leading-relaxed text-ink-secondary">{selected.setupExplanation}</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {[
                  ["Confidence", `${selected.confidenceScore}%`],
                  ["Entry", selected.entryPrice],
                  ["Stop loss", selected.stopLoss],
                  ["Take profit", selected.takeProfit],
                  ["Risk/reward", `${selected.riskReward.toFixed(2)}R`],
                  ["Current price", selected.currentPrice],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-md bg-inset p-2.5">
                    <div className="text-[9px] uppercase tracking-wider text-ink-tertiary">{label}</div>
                    <div className="mt-1 text-[12px] font-mono font-semibold text-ink">{value}</div>
                  </div>
                ))}
              </div>
              {selected.supportingEvidence?.length > 0 && (
                <ul className="list-disc space-y-1 pl-4 text-[10px] text-ink-secondary">
                  {selected.supportingEvidence.map((item, index) => <li key={index}>{item}</li>)}
                </ul>
              )}
              <div className="text-[9px] text-ink-tertiary">
                {new Date(selected.createdAt).toLocaleString("en-GB", { timeZone: timezone })} · {selected.dataSource}
              </div>
            </div>
          ) : history.length > 0 ? (
            <div className="overflow-hidden rounded-lg border border-outline">
              {history.map(row => (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => void openRecord(row.id)}
                  className="flex w-full items-center justify-between gap-3 border-b border-outline p-3 text-left last:border-0 hover:bg-inset"
                >
                  <span className="min-w-0">
                    <span className="block text-[11px] font-semibold text-ink">{row.symbol} · {row.direction}</span>
                    <span className="mt-1 block text-[9px] text-ink-tertiary">
                      {row.timeframes.join(" / ")} · {new Date(row.createdAt).toLocaleString("en-GB", { timeZone: timezone })}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-[11px] font-mono font-semibold text-ink">{row.confidenceScore}%</span>
                    <span className="block text-[9px] text-ink-tertiary">{row.setupState}</span>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState title="No saved chart analyses" description="Completed analyses will appear here for quick access." />
          )}
        </section>
      )}
      {navigation}
    </div>
  );
}
