import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import sharp from "sharp";
import { getActiveUser } from "@/lib/auth";
import { fetchModFlowAnalysisMarketData } from "@/lib/modflow-client";
import { runModFlowAnalysis } from "@/lib/engines/modflow";
import { analyzeLiquidityAndStructure } from "@/lib/engines/liquidity";
import type { Candle, OrderBookSnapshot } from "@/lib/market-data";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const frames = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "1d"] as const;
const ms: Record<(typeof frames)[number], number> = { "1m": 60000, "3m": 180000, "5m": 300000, "15m": 900000, "30m": 1800000, "1h": 3600000, "2h": 7200000, "4h": 14400000, "1d": 86400000 };
const Input = z.object({ symbol: z.literal("XAUUSD"), charts: z.array(z.object({ timeframe: z.enum(frames), imageDataUrl: z.string().max(4400035) })).length(4) });

function aggregate(candles: Awaited<ReturnType<typeof fetchModFlowAnalysisMarketData>>["candles"], timeframe: (typeof frames)[number], now: number): Candle[] {
  const frame = ms[timeframe];
  const buckets = new Map<number, Candle & { count: number }>();
  for (const c of candles) {
    const t = Math.floor(c.timestamp_ms / frame) * frame;
    if (t + frame > now) continue;
    const old = buckets.get(t);
    if (old) { old.high = Math.max(old.high, c.high); old.low = Math.min(old.low, c.low); old.close = c.close; old.volume += c.volume; old.buyVolume = (old.buyVolume ?? 0) + c.buy_volume; old.sellVolume = (old.sellVolume ?? 0) + c.sell_volume; old.count++; }
    else buckets.set(t, { time: t, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume, buyVolume: c.buy_volume, sellVolume: c.sell_volume, count: 1 });
  }
  const expected = frame / 60000;
  return [...buckets.values()].filter(x => x.count >= expected).sort((a,b) => a.time-b.time).slice(-120);
}

export async function POST(req: NextRequest) {
  try {
    const { user, isAuthenticated } = await getActiveUser();
    if (!isAuthenticated || !user) return NextResponse.json({ error: "Sign in to run combined chart analysis." }, { status: 401 });
    if (Number(req.headers.get("content-length")) > 14_000_000) return NextResponse.json({ error: "Combined upload is too large. Keep each screenshot under 3.3 MB." }, { status: 413 });
    const parsed = Input.safeParse(await req.json().catch(() => null));
    if (!parsed.success || new Set(parsed.data?.charts.map(x => x.timeframe)).size !== 4) return NextResponse.json({ error: "Choose four different supported timeframes and upload one screenshot for each." }, { status: 400 });
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) return NextResponse.json({ error: "OpenAI API is not configured on Freyr. Combined chart analysis cannot run." }, { status: 503 });

    const selectedFrames = parsed.data.charts.map(chart => chart.timeframe);
    const images: Array<{ timeframe: string; data: string }> = [];
    for (const chart of parsed.data.charts) {
      const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(chart.imageDataUrl);
      if (!match) return NextResponse.json({ error: `Invalid ${chart.timeframe.toUpperCase()} screenshot.` }, { status: 400 });
      const raw = Buffer.from(match[2], "base64");
      if (raw.length > 3_300_000) return NextResponse.json({ error: "Each screenshot must be under 3.3 MB." }, { status: 413 });
      const meta = await sharp(raw, { limitInputPixels: 16_000_000 }).metadata();
      if (!meta.width || meta.width < 80 || !meta.height || meta.height < 60 || (meta.pages ?? 1) > 1) return NextResponse.json({ error: `Unreadable ${chart.timeframe.toUpperCase()} screenshot.` }, { status: 400 });
      const clean = await sharp(raw).autoOrient().resize({ width: 1800, height: 1400, fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
      images.push({ timeframe: chart.timeframe, data: `data:image/webp;base64,${clean.toString("base64")}` });
    }

    // One authenticated pull from the hosted ModFlow engine supplies the common market snapshot.
    const live = await fetchModFlowAnalysisMarketData();
    if (live.data_age_ms > 180000 || live.orderbook?.stale) return NextResponse.json({ error: "ModFlow market data or order book is stale. No combined analysis was produced." }, { status: 503 });
    const now = Date.now();
    const book = live.orderbook;
    const bids = book?.bids ?? [], asks = book?.asks ?? [];
    const bid = bids[0]?.price ?? 0, ask = asks[0]?.price ?? 0, mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : 0;
    const depth: OrderBookSnapshot = book && mid > 0 ? { symbol: "XAUUSD", providerSymbol: live.provider_symbol, source: live.source, status: "LIVE", timestamp: book.timestamp_ms, fetchedAt: new Date().toISOString(), bestBid: bid, bestAsk: ask, midPrice: mid, spread: ask-bid, spreadBps: (ask-bid)/mid*10000, bids: bids.map((x,i)=>({price:x.price,size:x.quantity,orders:1,cumulative:bids.slice(0,i+1).reduce((s,y)=>s+y.quantity,0),notional:x.price*x.quantity})), asks: asks.map((x,i)=>({price:x.price,size:x.quantity,orders:1,cumulative:asks.slice(0,i+1).reduce((s,y)=>s+y.quantity,0),notional:x.price*x.quantity})), totalBidVolume:bids.reduce((s,x)=>s+x.quantity,0), totalAskVolume:asks.reduce((s,x)=>s+x.quantity,0) } : { symbol:"XAUUSD",providerSymbol:live.provider_symbol,source:"Unavailable",status:"UNAVAILABLE",timestamp:now,fetchedAt:new Date().toISOString(),bestBid:0,bestAsk:0,midPrice:0,spread:0,spreadBps:0,bids:[],asks:[],totalBidVolume:0,totalAskVolume:0 };
    const readings = selectedFrames.map(timeframe => {
      const candles = aggregate(live.candles, timeframe, now);
      if (candles.length < 15) throw new Error(`ModFlow has insufficient verified ${timeframe.toUpperCase()} candle history.`);
      const flow = runModFlowAnalysis({ symbol:"XAUUSD", timeframe, candles, candleStatus:"LIVE", candleSource:live.source, orderBook:depth });
      const structure = analyzeLiquidityAndStructure({ symbol:"XAUUSD", timeframe, candles });
      return { timeframe, bars:candles.length, currentPrice:candles.at(-1)!.close, bias:flow.summary.bias, structure:structure.trend, structureBias:structure.structureBias, delta:flow.summary.sessionDelta, poc:flow.volumeProfile.poc, vah:flow.volumeProfile.vah, val:flow.volumeProfile.val, bidPressurePct:depth.status==="LIVE"?flow.summary.bidPressurePct:null, askPressurePct:depth.status==="LIVE"?flow.summary.askPressurePct:null, validationNotes:flow.validationNotes, levels:structure.levels.slice(0,10).map(x=>({label:x.label,kind:x.kind,price:x.price,side:x.side,swept:x.swept})), events:structure.events.slice(-8).map(x=>({type:x.type,direction:x.direction,price:x.price,detail:x.detail})), zones:structure.zones.slice(0,6).map(x=>({label:x.label,direction:x.direction,high:x.high,low:x.low,mitigated:x.mitigated})) };
    });
    const visionInput = images.flatMap(x => [{ type:"input_text" as const, text:`This is the ${x.timeframe.toUpperCase()} XAUUSD chart. Analyze its visible price action, swing structure, trend, key levels, candle behaviour, chart annotations and relevant patterns. Do not assume unreadable values.` }, { type:"input_image" as const, detail:"high" as const, image_url:x.data }]);
    const prompt = `You are Freyr's chart-vision analyst. Analyze these four XAUUSD screenshots together as ONE market assessment, not four independent recommendations. Combine the attached verified hosted-ModFlow readings. Timeframe hierarchy follows the user-selected order from highest to lowest: ${selectedFrames.map(x => x.toUpperCase()).join(" → ")}. The first selected timeframe sets macro bias, the second qualifies it, the third identifies the setup, and the fourth refines the trigger. Explicitly identify conflicts. The ModFlow readings are authoritative for measured order flow; screenshot observations are visual evidence. Never invent numeric prices. Use only supplied verified level prices/current prices for numeric trade levels. If no defensible setup exists, return NO TRADE and zero entry/SL/TP. Confidence is evidence strength, not probability of profit; cap it at 65 when HTF and LTF conflict or live order book is unavailable. A trade plan must have direction consistent with evidence, entry zone, stop, at least one target, invalidation and risk explanation. Explain why BUY or SELL. Do not claim order-flow metrics not present in supplied data. Return concise but substantive structured JSON.`;
    const response = await fetch("https://api.openai.com/v1/responses", { method:"POST", cache:"no-store", signal:AbortSignal.timeout(45000), headers:{Authorization:`Bearer ${apiKey}`,"Content-Type":"application/json"}, body:JSON.stringify({ model:process.env.FREYR_CHART_VISION_MODEL || "gpt-6.1-terra", store:false, max_output_tokens:1800, instructions:prompt, input:[{role:"user",content:[{type:"input_text",text:`Verified live ModFlow market snapshot (source ${live.source}, age ${live.data_age_ms}ms, orderbook ${depth.status}):\n${JSON.stringify(readings)}\n\nReturn the single collective analysis for these four screenshots.`},...visionInput]}], text:{format:{type:"json_schema",name:"freyr_combined_analysis",strict:true,schema:{type:"object",additionalProperties:false,required:["verdict","confidence","thesis","timeframeAnalysis","orderFlow","entryZone","stopLoss","targets","invalidation","risk","executionPlan","noTradeReason"],properties:{verdict:{type:"string",enum:["BULLISH","BEARISH","NO TRADE"]},confidence:{type:"integer",minimum:0,maximum:100},thesis:{type:"string"},timeframeAnalysis:{type:"array",items:{type:"object",additionalProperties:false,required:["timeframe","bias","reading"],properties:{timeframe:{type:"string"},bias:{type:"string"},reading:{type:"string"}}}},orderFlow:{type:"string"},entryZone:{type:"object",additionalProperties:false,required:["low","high","reason"],properties:{low:{type:"number"},high:{type:"number"},reason:{type:"string"}}},stopLoss:{type:"number"},targets:{type:"array",items:{type:"object",additionalProperties:false,required:["label","price","reason"],properties:{label:{type:"string"},price:{type:"number"},reason:{type:"string"}}}},invalidation:{type:"string"},risk:{type:"string"},executionPlan:{type:"string"},noTradeReason:{type:"string"}}}}}}) });
    if (!response.ok) { const detail = await response.text().catch(()=> ""); throw new Error(`OpenAI chart interpretation failed (${response.status}): ${detail.slice(0,220)}`); }
    const payload = await response.json() as { output?: Array<{content?:Array<{type:string;text?:string}>}> };
    const raw = payload.output?.flatMap(x=>x.content??[]).find(x=>x.type==="output_text")?.text;
    if (!raw) throw new Error("OpenAI returned no combined chart interpretation.");
    const result = JSON.parse(raw) as Record<string, any>;
    const valid = ["BULLISH","BEARISH","NO TRADE"].includes(result.verdict) && Number.isInteger(result.confidence) && result.confidence>=0 && result.confidence<=100 && Array.isArray(result.timeframeAnalysis) && result.timeframeAnalysis.length===4;
    if (!valid) throw new Error("Combined analysis failed output validation.");
    if (result.verdict==="NO TRADE") { result.entryZone={low:0,high:0,reason:"No trade"}; result.stopLoss=0; result.targets=[]; }
    else {
      const prices=[result.entryZone?.low,result.entryZone?.high,result.stopLoss,...(result.targets??[]).map((x:any)=>x.price)];
      if (prices.some((x:any)=>typeof x!=="number"||!Number.isFinite(x)||x<=0)) throw new Error("Analysis returned invalid trade prices.");
      if (result.verdict==="BULLISH" && !(result.stopLoss < result.entryZone.low && result.targets.every((x:any)=>x.price>result.entryZone.high))) throw new Error("Bullish plan has inconsistent risk levels; rerun analysis.");
      if (result.verdict==="BEARISH" && !(result.stopLoss > result.entryZone.high && result.targets.every((x:any)=>x.price<result.entryZone.low))) throw new Error("Bearish plan has inconsistent risk levels; rerun analysis.");
    }
    return NextResponse.json({ analysis:result, readings, market:"XAUUSD", source:live.source, dataAgeMs:live.data_age_ms, orderBookStatus:depth.status, generatedAt:new Date().toISOString() }, { headers:{"Cache-Control":"private, no-store"} });
  } catch (error) {
    console.error("Combined screenshot analysis failed:", error);
    return NextResponse.json({ error:error instanceof Error?error.message:"Combined chart analysis failed." }, {status:500});
  }
}
