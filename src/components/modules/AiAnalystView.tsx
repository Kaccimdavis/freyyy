"use client";

import { useCallback, useState, type ReactNode } from "react";
import { ChevronDown, History, RefreshCw } from "lucide-react";
import { ScreenshotAnalyzePanel } from "@/components/modules/ScreenshotAnalyzePanel";
import { Button, EmptyState, ErrorBanner, type NavTab, PanelSkeleton } from "@/components/ui/primitives";

type ArchiveRow = { id: number; symbol: string; timeframes: string[]; createdAt: string };
type ArchiveRecord = ArchiveRow & {
  charts: Array<{ timeframe: string; name: string; imageDataUrl: string }>;
  result: {
    analysis?: {
      verdict?: string;
      confidence?: number;
      thesis?: string;
      timeframeAnalysis?: Array<{ timeframe: string; bias: string; visionBias?: string; reading: string }>;
      orderFlow?: string;
      entryZone?: { low: number; high: number; reason: string };
      stopLoss?: number;
      targets?: Array<{ label: string; price: number; reason: string }>;
      invalidation?: string;
      risk?: string;
      executionPlan?: string;
      noTradeReason?: string;
    };
    generatedAt?: string;
    source?: string;
    orderBookStatus?: string;
  };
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
      const response = await fetch("/api/analyst/archive", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Unable to load chart archive.");
      setHistory(data.history ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load chart archive.");
    } finally {
      setLoading(false);
    }
  }, []);

  async function toggleArchive() {
    const next = !archiveOpen;
    setArchiveOpen(next);
    if (next) await load();
  }

  async function openRecord(id: number) {
    setError("");
    try {
      const response = await fetch(`/api/analyst/archive/${id}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Unable to open saved chart.");
      setSelected(data.archive);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to open saved chart.");
    }
  }

  const analysis = selected?.result.analysis;

  return (
    <div className="space-y-4">
      <ScreenshotAnalyzePanel />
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
            <span className="block text-[10px] text-ink-tertiary">Saved screenshots and their analysis reports</span>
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
                <div className="text-[12px] font-semibold text-ink">{selected.symbol} · {analysis?.verdict ?? "Saved analysis"}</div>
                <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>Back to list</Button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {selected.charts.map(chart => (
                  <div key={chart.timeframe} className="min-w-0 space-y-1">
                    <img src={chart.imageDataUrl} alt={`${chart.timeframe} saved chart`} className="h-28 w-full rounded-md border border-outline bg-black object-contain" />
                    <div className="truncate text-[9px] text-ink-tertiary">{chart.timeframe.toUpperCase()} · {chart.name}</div>
                  </div>
                ))}
              </div>
              <div className="rounded-md bg-inset p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] uppercase tracking-wider text-ink-tertiary">Confluence confidence</span>
                  <strong className="text-[13px] text-ink">{analysis?.confidence ?? 0}%</strong>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-ink-secondary">{analysis?.thesis ?? "No thesis was saved."}</p>
              </div>
              {analysis?.timeframeAnalysis?.map(item => (
                <div key={item.timeframe} className="rounded-md border border-outline p-2.5">
                  <div className="text-[10px] font-semibold text-ink">{item.timeframe.toUpperCase()} · {item.bias}</div>
                  <p className="mt-1 text-[10px] leading-relaxed text-ink-secondary">{item.reading}</p>
                </div>
              ))}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <div className="rounded-md bg-inset p-2"><div className="text-[9px] text-ink-tertiary">Entry zone</div><div className="text-[11px] font-mono text-ink">{analysis?.entryZone ? `${analysis.entryZone.low.toFixed(2)}–${analysis.entryZone.high.toFixed(2)}` : "—"}</div></div>
                <div className="rounded-md bg-inset p-2"><div className="text-[9px] text-ink-tertiary">Stop loss</div><div className="text-[11px] font-mono text-ink">{analysis?.stopLoss ? analysis.stopLoss.toFixed(2) : "—"}</div></div>
                <div className="rounded-md bg-inset p-2"><div className="text-[9px] text-ink-tertiary">Target</div><div className="text-[11px] font-mono text-ink">{analysis?.targets?.[0]?.price?.toFixed(2) ?? "—"}</div></div>
              </div>
              {analysis?.orderFlow && <p className="text-[10px] leading-relaxed text-ink-secondary">{analysis.orderFlow}</p>}
              <div className="text-[9px] text-ink-tertiary">
                {new Date(selected.createdAt).toLocaleString("en-GB", { timeZone: timezone })} · {selected.result.source ?? "ModFlow"}
              </div>
            </div>
          ) : history.length > 0 ? (
            <div className="overflow-hidden rounded-lg border border-outline">
              {history.map(row => (
                <button key={row.id} type="button" onClick={() => void openRecord(row.id)}
                  className="flex w-full items-center justify-between gap-3 border-b border-outline p-3 text-left last:border-0 hover:bg-inset">
                  <span className="min-w-0">
                    <span className="block text-[11px] font-semibold text-ink">{row.symbol} · {row.timeframes.map(x => x.toUpperCase()).join(" / ")}</span>
                    <span className="mt-1 block text-[9px] text-ink-tertiary">{new Date(row.createdAt).toLocaleString("en-GB", { timeZone: timezone })}</span>
                  </span>
                  <span className="shrink-0 text-[10px] text-ink-secondary">Open chart <span aria-hidden="true">›</span></span>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState title="No saved chart analyses" description="After a successful analysis, all four screenshots and the complete report will be stored here." />
          )}
        </section>
      )}
      {navigation}
    </div>
  );
}
