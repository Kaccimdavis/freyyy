"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, RefreshCw } from "lucide-react";
import { Button, ErrorBanner, Panel } from "@/components/ui/primitives";

type Toolkit = {
  source: string; dataAgeMs: number;
  vwap: { value: number; upper1: number; lower1: number; upper2: number; lower2: number; samples: number; setup: { signal: string; direction: string; confirmed: boolean; triggerPrice: number | null; reason: string } };
  dom: { status: string; bestBid: number; bestAsk: number; spread: number; bidVolume: number; askVolume: number; bidSharePct: number | null; walls: Array<{ side: string; price: number; size: number; notional: number }> };
  footprint: { status: string; detail: string };
  volumeProfile: { status: string; poc: number; vah: number; val: number };
  heatmap: { status: string; detail: string };
  delta: { latest: number | null; cvdSlope: string; events: Array<{ type: string; side: string; price: number; detail: string }> };
};

const fmt = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? "—" : value.toFixed(2);

export function OrderFlowToolkitPanel() {
  const [data, setData] = useState<Toolkit | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setError("");
    try {
      const response = await fetch("/api/modflow/toolkit", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Order-flow toolkit unavailable.");
      setData(payload as Toolkit);
    } catch (err) {
      setData(null);
      setError(err instanceof Error ? err.message : "Order-flow toolkit unavailable.");
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); const timer = window.setInterval(() => void load(), 30_000); return () => window.clearInterval(timer); }, [load]);

  return <Panel>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-tertiary">Live market tools</div><h3 className="mt-1 text-sm font-semibold text-ink">Order-flow toolkit</h3></div>
      <Button size="sm" variant="secondary" onClick={() => void load()} disabled={loading}><RefreshCw className="h-3.5 w-3.5"/> Refresh</Button>
    </div>
    {error && <div className="mt-3"><ErrorBanner message={error} onRetry={() => void load()}/></div>}
    {loading && !data && <p className="mt-3 text-xs text-ink-secondary">Loading verified market data…</p>}
    {data && <>
      <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-5">
        {[
          ["VWAP", fmt(data.vwap.value)], ["DOM", data.dom.status], ["Footprint", data.footprint.status === "AGGRESSOR_CANDLE_DATA" ? "Aggressor bars" : "Partial"],
          ["Volume Profile", "POC / VAH / VAL"], ["Heatmap", data.heatmap.status],
        ].map(([label, value]) => <div key={label} className="rounded-lg bg-inset p-3"><div className="text-[10px] text-ink-tertiary">{label}</div><div className="mt-1 text-xs font-semibold text-ink">{value}</div></div>)}
      </div>
      <div className="mt-3 rounded-lg border border-outline p-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-ink"><Activity size={14}/> VWAP session bands · UTC session</div>
        <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
          {[["Upper 2σ",data.vwap.upper2],["Upper 1σ",data.vwap.upper1],["VWAP",data.vwap.value],["Lower 1σ",data.vwap.lower1],["Lower 2σ",data.vwap.lower2]].map(([label,value]) => <div key={String(label)}><div className="text-[10px] text-ink-tertiary">{label}</div><div className="mt-1 font-mono font-semibold text-ink">{fmt(Number(value))}</div></div>)}
        </div>
        <div className="mt-3 rounded-md bg-inset p-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[10px] font-bold uppercase tracking-wide text-ink-secondary">Latest VWAP setup</span><span className={data.vwap.setup.confirmed ? "text-xs font-bold text-bull" : "text-xs font-semibold text-ink-secondary"}>{data.vwap.setup.signal.replaceAll("_"," ")}</span></div>
          <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">{data.vwap.setup.reason}</p>
        </div>
      </div>
      <div className="mt-3 grid gap-2 md:grid-cols-2">
        <div className="rounded-lg border border-outline p-3"><div className="text-xs font-semibold text-ink">DOM · live top of book</div><div className="mt-2 grid grid-cols-2 gap-2 text-[11px]"><span>Best bid <b>{fmt(data.dom.bestBid)}</b></span><span>Best ask <b>{fmt(data.dom.bestAsk)}</b></span><span>Spread <b>{fmt(data.dom.spread)}</b></span><span>Bid share <b>{data.dom.bidSharePct == null ? "—" : data.dom.bidSharePct.toFixed(1) + "%"}</b></span></div></div>
        <div className="rounded-lg border border-outline p-3"><div className="text-xs font-semibold text-ink">Volume Profile</div><div className="mt-2 grid grid-cols-3 gap-2 text-[11px]"><span>POC <b>{fmt(data.volumeProfile.poc)}</b></span><span>VAH <b>{fmt(data.volumeProfile.vah)}</b></span><span>VAL <b>{fmt(data.volumeProfile.val)}</b></span></div></div>
        <div className="rounded-lg border border-outline p-3"><div className="text-xs font-semibold text-ink">Footprint / aggressor tape</div><p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">{data.footprint.detail}</p></div>
        <div className="rounded-lg border border-outline p-3"><div className="text-xs font-semibold text-ink">Liquidity heatmap</div><p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">{data.heatmap.detail}</p></div>
      </div>
      <div className="mt-3 text-[10px] text-ink-tertiary">Source: {data.source} · Data age: {Math.round(data.dataAgeMs / 1000)}s · Delta {fmt(data.delta.latest)} · CVD {data.delta.cvdSlope}</div>
      {data.delta.events.length > 0 && <div className="mt-2 space-y-1">{data.delta.events.slice(-4).map((event,index)=><div key={index} className="rounded bg-inset p-2 text-[10px] text-ink-secondary">{event.type} · {event.side} · {fmt(event.price)} · {event.detail}</div>)}</div>}
    </>}
  </Panel>;
}
