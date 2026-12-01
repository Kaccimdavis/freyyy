"use client";

import { useCallback, useEffect, useState } from "react";
import { History, RefreshCw, ChevronDown } from "lucide-react";
import { Button, EmptyState, ErrorBanner, PanelSkeleton } from "@/components/ui/primitives";

type ArchiveRow = { id: number; symbol: string; timeframes: string[]; direction: string; setupState: string; confidenceScore: number; createdAt: string };
type ArchiveRecord = ArchiveRow & { currentPrice: number; entryPrice: number; stopLoss: number; takeProfit: number; riskReward: number; setupExplanation: string; supportingEvidence: string[]; dataSource: string };

export function ChartAnalysisArchive({ timezone }: { timezone: string }) {
  const [history, setHistory] = useState<ArchiveRow[]>([]);
  const [selected, setSelected] = useState<ArchiveRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/analyst?current=0&historyLimit=60", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Unable to load chart analysis history.");
      setHistory(data.history ?? []);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load chart analysis history."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const open = async (id: number) => {
    setError("");
    try {
      const response = await fetch(`/api/analyst/${id}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Unable to open archived analysis.");
      setSelected(data.analysis);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to open archived analysis."); }
  };
  return <details className="freyr-panel group p-4">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
      <span className="flex items-center gap-2 text-sm font-semibold text-ink"><History size={16} /> Chart analysis archive <span className="text-xs font-normal text-ink-tertiary">{history.length}</span></span>
      <ChevronDown size={17} className="text-ink-tertiary transition-transform group-open:rotate-180" />
    </summary>
    <div className="mt-3 space-y-3">
      <div className="flex justify-end"><Button size="sm" variant="secondary" onClick={() => void load()}><RefreshCw size={13}/> Refresh</Button></div>
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      {loading ? <PanelSkeleton rows={3}/> : selected ? <div className="space-y-3 rounded-xl border border-outline p-3">
        <div className="flex items-center justify-between gap-2"><strong className="text-sm">{selected.symbol} · Archived analysis</strong><Button size="sm" variant="ghost" onClick={() => setSelected(null)}>Back</Button></div>
        <p className="text-sm text-ink-secondary">{selected.setupExplanation}</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {[[ "Direction", selected.direction ],[ "Confidence", `${selected.confidenceScore}%` ],[ "Entry", selected.entryPrice ],[ "Stop loss", selected.stopLoss ],[ "Take profit", selected.takeProfit ],[ "Risk/reward", `${selected.riskReward.toFixed(2)}R` ]].map(([label,value]) => <div key={String(label)} className="rounded-lg bg-inset p-2"><div className="text-[10px] text-ink-tertiary">{label}</div><div className="text-sm text-ink">{value}</div></div>)}
        </div>
        <p className="text-[10px] text-ink-tertiary">{new Date(selected.createdAt).toLocaleString("en-GB",{timeZone:timezone})} · {selected.dataSource}</p>
        {selected.supportingEvidence?.length > 0 && <ul className="list-disc space-y-1 pl-5 text-xs text-ink-secondary">{selected.supportingEvidence.map((item,i)=><li key={i}>{item}</li>)}</ul>}
      </div> : history.length ? <div className="overflow-hidden rounded-xl border border-outline">
        {history.map(row=><button key={row.id} onClick={()=>void open(row.id)} className="flex w-full items-center justify-between gap-3 border-b border-outline p-3 text-left last:border-0 hover:bg-inset">
          <span className="min-w-0"><span className="block text-sm font-medium text-ink">{row.symbol} · {row.direction}</span><span className="text-[11px] text-ink-tertiary">{row.timeframes.join(" / ")} · {new Date(row.createdAt).toLocaleString("en-GB",{timeZone:timezone})}</span></span>
          <span className="shrink-0 text-right"><span className="block text-sm font-mono text-ink">{row.confidenceScore}%</span><span className="text-[10px] text-ink-tertiary">{row.setupState}</span></span>
        </button>)}
      </div> : <EmptyState title="No archived chart analyses" description="Completed chart analyses will be saved here." />}
    </div>
  </details>;
}
