"use client";

import { useRef, useState } from "react";
import { ImagePlus, LoaderCircle, X, RotateCcw } from "lucide-react";
import { Button, ErrorBanner, SectionLabel } from "@/components/ui/primitives";

const FRAMES = ["4h", "1h", "15m", "5m"] as const;
type Frame = (typeof FRAMES)[number];
type Chart = { name:string; data:string };
type Result = {
  verdict:"BULLISH"|"BEARISH"|"NO TRADE"; confidence:number; thesis:string;
  timeframeAnalysis:Array<{timeframe:string;bias:string;reading:string}>;
  orderFlow:string; entryZone:{low:number;high:number;reason:string}; stopLoss:number;
  targets:Array<{label:string;price:number;reason:string}>; invalidation:string; risk:string;
  executionPlan:string; noTradeReason:string;
};
type BatchResult = { analysis:Result; readings:Array<{timeframe:string;bias:string;structure:string;delta:number|null;poc:number|null;vah:number|null;val:number|null;bidPressurePct:number|null;askPressurePct:number|null;validationNotes:string[]}>; source:string; dataAgeMs:number; orderBookStatus:string; generatedAt:string };

function price(value:number|null|undefined) { return value==null||!Number.isFinite(value)||value===0?"—":value.toFixed(2); }

export function ScreenshotAnalyzePanel() {
  const [charts,setCharts]=useState<Partial<Record<Frame,Chart>>>({});
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState<BatchResult|null>(null);
  const [error,setError]=useState("");
  const refs=useRef<Partial<Record<Frame,HTMLInputElement|null>>>({});

  async function choose(frame:Frame,file?:File) {
    if(!file)return;
    if(!["image/png","image/jpeg","image/webp"].includes(file.type)){setError("Use PNG, JPEG or WebP screenshots.");return;}
    if(file.size>3_300_000){setError("Each screenshot must be under 3.3 MB.");return;}
    try {
      const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>typeof reader.result==="string"?resolve(reader.result):reject(new Error("Could not read image."));reader.onerror=()=>reject(new Error("Could not read image."));reader.readAsDataURL(file);});
      setCharts(previous=>({...previous,[frame]:{name:file.name,data}}));setResult(null);setError("");
    } catch(e){setError(e instanceof Error?e.message:"Could not read screenshot.");}
  }

  async function analyze() {
    if(busy||!FRAMES.every(f=>charts[f]?.data))return;
    setBusy(true);setError("");setResult(null);
    try {
      const response=await fetch("/api/analyst/screenshot/batch",{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",body:JSON.stringify({symbol:"XAUUSD",charts:FRAMES.map(timeframe=>({timeframe,imageDataUrl:charts[timeframe]!.data}))})});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error??"Combined chart analysis failed.");
      setResult(data as BatchResult);
    } catch(e){setError(e instanceof Error?e.message:"Combined chart analysis failed.");}
    finally{setBusy(false);}
  }

  const a=result?.analysis;
  return <section className="freyr-panel space-y-4 p-4 sm:p-5" aria-label="Unified four-chart XAUUSD analysis">
    <div>
      <SectionLabel>Analyze · XAUUSD</SectionLabel>
      <h2 className="mt-1 text-[16px] font-semibold text-ink">Unified multi-timeframe analysis</h2>
      <p className="mt-1 max-w-[65ch] text-[12px] leading-relaxed text-ink-secondary">Upload all four charts. Freyr sends them through one combined analysis using OpenAI chart vision and verified hosted ModFlow market and order-flow data. You receive one market verdict and one trading plan.</p>
    </div>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {FRAMES.map(frame=>{const chart=charts[frame];return <div key={frame} className="freyr-inset min-w-0 space-y-2 p-3">
        <div className="flex items-center justify-between"><div><div className="text-[13px] font-semibold text-ink">{frame.toUpperCase()} chart</div><div className="text-[10px] text-ink-secondary">Gold · XAUUSD</div></div>
          {chart&&<button type="button" aria-label={`Remove ${frame} screenshot`} className="rounded-md p-1.5 text-ink-secondary hover:bg-panel" onClick={()=>{setCharts(p=>({...p,[frame]:undefined}));setResult(null);}}><X size={14}/></button>}
        </div>
        {chart?<><img src={chart.data} alt={`${frame} uploaded chart`} className="h-36 w-full rounded-lg bg-black object-contain"/><p className="truncate text-[10px] text-ink-tertiary">{chart.name}</p></>:<button type="button" className="freyr-analysis-tile flex min-h-36 w-full flex-col items-center justify-center gap-2" onClick={()=>refs.current[frame]?.click()}><ImagePlus size={22}/><span className="text-[12px] font-medium">Add {frame.toUpperCase()} screenshot</span><span className="text-[10px] text-ink-secondary">PNG, JPEG or WebP · max 3.3 MB</span></button>}
        <input ref={node=>{refs.current[frame]=node;}} className="sr-only" type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{void choose(frame,e.target.files?.[0]);e.currentTarget.value="";}}/>
      </div>;})}
    </div>
    {error&&<ErrorBanner message={error}/>}
    <Button size="md" variant="primary" className="w-full" disabled={busy||!FRAMES.every(f=>charts[f]?.data)} onClick={()=>void analyze()}>
      {busy?<><LoaderCircle size={15} className="animate-spin"/> Reading charts and reconciling ModFlow evidence…</>:result?<><RotateCcw size={14}/> Run combined analysis again</>:"Analyze all four charts"}
    </Button>
    <p className="text-[10px] text-ink-tertiary">{FRAMES.filter(f=>charts[f]?.data).length} of 4 screenshots uploaded · all four are required.</p>
    {a&&<div className="space-y-4 border-t border-outline pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><div className="text-[10px] uppercase tracking-wider text-ink-tertiary">Collective market verdict</div><div className={`mt-1 text-2xl font-bold ${a.verdict==="BULLISH"?"text-bull":a.verdict==="BEARISH"?"text-bear":"text-ink"}`}>{a.verdict}</div></div>
        <div className="text-right"><div className="text-[10px] uppercase tracking-wider text-ink-tertiary">Analysis confidence</div><div className="mt-1 text-2xl font-semibold text-ink">{a.confidence}%</div></div>
      </div>
      <div className="rounded-lg bg-panel p-3"><div className="text-[10px] font-semibold uppercase tracking-wider text-ink-secondary">Why the system favours this direction</div><p className="mt-1 text-[12px] leading-relaxed text-ink">{a.thesis}</p>{a.noTradeReason&&a.verdict==="NO TRADE"&&<p className="mt-2 text-[12px] text-ink-secondary">{a.noTradeReason}</p>}</div>
      <div><div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">Top-down timeframe analysis</div><div className="space-y-2">{a.timeframeAnalysis.map(t=><div key={t.timeframe} className="rounded-lg border border-outline p-3"><div className="flex items-center justify-between"><span className="text-[12px] font-semibold text-ink">{t.timeframe}</span><span className="text-[10px] font-semibold text-ink-secondary">{t.bias}</span></div><p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">{t.reading}</p></div>)}</div></div>
      <div className="rounded-lg border border-outline p-3"><div className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">ModFlow order-flow evidence</div><p className="mt-1 text-[11px] leading-relaxed text-ink">{a.orderFlow}</p><div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">{result!.readings.map(r=><div key={r.timeframe} className="rounded-md bg-panel p-2"><div className="text-[9px] uppercase text-ink-tertiary">{r.timeframe} · delta</div><div className="mt-1 text-[11px] font-semibold text-ink">{r.delta==null?"—":r.delta.toFixed(2)}</div><div className="mt-1 text-[9px] text-ink-tertiary">Structure: {r.structure}</div></div>)}</div></div>
      <div><div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">Trade plan</div><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{[["Entry zone",a.verdict==="NO TRADE"?"—":`${price(a.entryZone.low)} – ${price(a.entryZone.high)}`],["Stop loss",price(a.stopLoss)],["First target",price(a.targets[0]?.price)],["Order book",result!.orderBookStatus]].map(([label,value])=><div key={label} className="rounded-lg bg-panel p-3"><div className="text-[9px] uppercase tracking-wider text-ink-tertiary">{label}</div><div className="mt-1 break-words text-[12px] font-semibold text-ink">{value}</div></div>)}</div>
        {a.verdict!=="NO TRADE"&&<><p className="mt-2 text-[11px] text-ink-secondary">{a.entryZone.reason}</p><div className="mt-2 space-y-2">{a.targets.map(t=><div key={t.label} className="flex items-start justify-between gap-3 rounded-md border border-outline p-2"><div><div className="text-[11px] font-medium text-ink">{t.label}</div><div className="text-[10px] text-ink-secondary">{t.reason}</div></div><div className="text-[11px] font-semibold text-ink">{price(t.price)}</div></div>)}</div></>}
      </div>
      <div className="grid gap-2 sm:grid-cols-2"><div className="rounded-lg bg-panel p-3"><div className="text-[10px] font-semibold uppercase text-ink-secondary">Invalidation</div><p className="mt-1 text-[11px] leading-relaxed text-ink">{a.invalidation}</p></div><div className="rounded-lg bg-panel p-3"><div className="text-[10px] font-semibold uppercase text-ink-secondary">Risk</div><p className="mt-1 text-[11px] leading-relaxed text-ink">{a.risk}</p></div></div>
      <div className="rounded-lg border border-outline p-3"><div className="text-[10px] font-semibold uppercase text-ink-secondary">Execution plan</div><p className="mt-1 text-[11px] leading-relaxed text-ink">{a.executionPlan}</p></div>
      <p className="text-[10px] text-ink-tertiary">Hosted ModFlow · {result!.source} · market data age {Math.round(result!.dataAgeMs/1000)}s · {new Date(result!.generatedAt).toLocaleString()}</p>
    </div>}
  </section>;
}
