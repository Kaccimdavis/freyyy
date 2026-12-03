import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getActiveUser } from "@/lib/auth";
import { fetchModFlowAnalysisMarketData } from "@/lib/modflow-client";
import { runModFlowAnalysis } from "@/lib/engines/modflow";
import { analyzeLiquidityAndStructure } from "@/lib/engines/liquidity";
import { computeAtr, type Candle, type OrderBookSnapshot } from "@/lib/market-data";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const frames = ["1d", "4h", "1h", "15m"] as const;
const ms: Record<(typeof frames)[number], number> = { "15m": 900000, "1h": 3600000, "4h": 14400000, "1d": 86400000 };
const Input = z.object({ symbol: z.literal("XAUUSD") });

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
    const parsed = Input.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "This analysis supports XAUUSD only." }, { status: 400 });
    const selectedFrames = [...frames];
    const live = await fetchModFlowAnalysisMarketData();
    const now = Date.now();
    if (live.data_age_ms > 180000 || !live.orderbook || live.orderbook.stale || now - live.orderbook.timestamp_ms > 180000 || live.orderbook.timestamp_ms > now + 30_000) {
      return NextResponse.json({ error: "ModFlow market data or live order book is stale or unavailable. No analysis was produced." }, { status: 503 });
    }
    const latestCandle = live.candles.at(-1);
    if (!latestCandle || now - latestCandle.timestamp_ms > 180000 || latestCandle.timestamp_ms > now + 30_000) {
      return NextResponse.json({ error: "The latest XAUUSD candle is stale. No analysis was produced." }, { status: 503 });
    }
    if (!live.orderbook.bids.length || !live.orderbook.asks.length || live.orderbook.bids[0].price <= 0 || live.orderbook.asks[0].price <= live.orderbook.bids[0].price) {
      return NextResponse.json({ error: "ModFlow returned an invalid live order book. No analysis was produced." }, { status: 503 });
    }
    const book = live.orderbook;
    const bids = book?.bids ?? [], asks = book?.asks ?? [];
    const bid = bids[0]?.price ?? 0, ask = asks[0]?.price ?? 0, mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : 0;
    const depth: OrderBookSnapshot = book && mid > 0 ? { symbol:"XAUUSD",providerSymbol:live.provider_symbol,source:live.source,status:"LIVE",timestamp:book.timestamp_ms,fetchedAt:new Date().toISOString(),bestBid:bid,bestAsk:ask,midPrice:mid,spread:ask-bid,spreadBps:(ask-bid)/mid*10000,bids:bids.map((x,i)=>({price:x.price,size:x.quantity,orders:1,cumulative:bids.slice(0,i+1).reduce((s,y)=>s+y.quantity,0),notional:x.price*x.quantity})),asks:asks.map((x,i)=>({price:x.price,size:x.quantity,orders:1,cumulative:asks.slice(0,i+1).reduce((s,y)=>s+y.quantity,0),notional:x.price*x.quantity})),totalBidVolume:bids.reduce((s,x)=>s+x.quantity,0),totalAskVolume:asks.reduce((s,x)=>s+x.quantity,0) } : { symbol:"XAUUSD",providerSymbol:live.provider_symbol,source:"Unavailable",status:"UNAVAILABLE",timestamp:now,fetchedAt:new Date().toISOString(),bestBid:0,bestAsk:0,midPrice:0,spread:0,spreadBps:0,bids:[],asks:[],totalBidVolume:0,totalAskVolume:0 };
    const readings = selectedFrames.map(timeframe => {
      const candles = aggregate(live.candles, timeframe, now);
      const requiredBars = timeframe === "1d" ? 33 : 30;
      if (candles.length < requiredBars) throw new Error(`ModFlow has insufficient verified ${timeframe.toUpperCase()} candle history (need ${requiredBars} completed bars; received ${candles.length}).`);
      const flow = runModFlowAnalysis({ symbol:"XAUUSD",timeframe,candles,candleStatus:"LIVE",candleSource:live.source,orderBook:depth });
      const structure = analyzeLiquidityAndStructure({ symbol:"XAUUSD",timeframe,candles });
      return { timeframe,bars:candles.length,currentPrice:live.current_price,lastCompletedClose:candles.at(-1)!.close,bias:flow.summary.bias,setupConfirmation:flow.summary.setupConfirmation,structure:structure.trend,structureBias:structure.structureBias,delta:flow.summary.sessionDelta,cvdSlope:flow.summary.cvdSlope,poc:flow.volumeProfile.poc,vah:flow.volumeProfile.vah,val:flow.volumeProfile.val,bidPressurePct:depth.status==="LIVE"?flow.summary.bidPressurePct:null,askPressurePct:depth.status==="LIVE"?flow.summary.askPressurePct:null,bookImbalancePct:depth.status==="LIVE"?flow.summary.bookImbalancePct:null,hasAggressorVolume:candles.slice(-96).every(c=>Number.isFinite(c.buyVolume)&&Number.isFinite(c.sellVolume)&&(c.buyVolume??0)+(c.sellVolume??0)>0),validationNotes:flow.validationNotes,levels:structure.levels.slice(0,12).map(x=>({label:x.label,kind:x.kind,price:x.price,side:x.side,swept:x.swept})),events:structure.events.slice(-12).map(x=>({type:x.type,direction:x.direction,price:x.price,detail:x.detail})),zones:structure.zones.slice(0,8).map(x=>({label:x.label,direction:x.direction,high:x.high,low:x.low,mitigated:x.mitigated})),flowEvents:flow.events.slice(-8).map(x=>({time:x.time,type:x.type,side:x.side,price:x.price,detail:x.detail}))};
    });
    const bull = readings.filter(x=>x.bias==="BULLISH" && x.structure!=="BEARISH").length;
    const bear = readings.filter(x=>x.bias==="BEARISH" && x.structure!=="BULLISH").length;
    const direction = bull>=3 ? "BULLISH" : bear>=3 ? "BEARISH" : "NO TRADE";
    const aligned = direction==="BULLISH" ? bull : direction==="BEARISH" ? bear : 0;
    const last = readings[readings.length-1];
    const higher = readings.slice(0,2);
    const lower = readings.slice(2);
    const structureEvents = readings.flatMap(x=>x.events);
    const sweeps = structureEvents.filter(x=>x.type==="SWEEP" || x.type==="STOP_HUNT");
    const bos = structureEvents.filter(x=>x.type==="BOS" || x.type==="CHOCH");
    const zones = readings.flatMap(x=>x.zones).filter(x=>!x.mitigated && x.direction===direction);
    const executionCandles = aggregate(live.candles, "15m", now);
    const orderFlowSupport = direction==="BULLISH" ? last.delta>0 && last.bidPressurePct!==null && last.bidPressurePct>50 : direction==="BEARISH" ? last.delta<0 && last.askPressurePct!==null && last.askPressurePct>50 : false;
    const recentExecutionStart = executionCandles.at(-3)?.time ?? 0;
    const deltaFlipConfirmed = last.flowEvents.some(x=>x.time>=recentExecutionStart && x.type==="DELTA_FLIP" && x.side===direction);
    const absorptionConfirmed = last.flowEvents.some(x=>x.time>=recentExecutionStart && x.type==="ABSORPTION" && x.side===direction);
    const evidence = [
      {label:"Multi-timeframe trend and structure alignment",points:aligned>=4?80:aligned===3?70:0,detail:`${aligned}/4 timeframes aligned`},
      {label:"Higher-timeframe agreement",points:higher.every(x=>x.bias===direction && x.structure!== (direction==="BULLISH"?"BEARISH":"BULLISH"))?15:0,detail:"1D and 4H direction check"},
      {label:"Break of structure / change of character",points:bos.some(x=>x.direction===direction)?15:0,detail:`${bos.filter(x=>x.direction===direction).length} matching BOS/CHOCH events`},
      {label:"Liquidity sweep",points:sweeps.some(x=>x.direction===direction)?15:0,detail:`${sweeps.filter(x=>x.direction===direction).length} matching liquidity sweeps`},
      {label:"Unmitigated supply/demand zone",points:zones.length?10:0,detail:`${zones.length} matching unmitigated zones`},
      {label:"Delta flip",points:deltaFlipConfirmed && last.hasAggressorVolume?10:0,detail:deltaFlipConfirmed && last.hasAggressorVolume?"15M delta flip adds 10 confluence points":"No verified 15M delta flip; does not independently block a VWAP setup"},
      {label:"Absorption",points:absorptionConfirmed && last.hasAggressorVolume?10:0,detail:absorptionConfirmed && last.hasAggressorVolume?"15M absorption adds 10 confluence points; candle/volume pattern, not proof of hidden orders":"No verified 15M absorption; does not independently block a VWAP setup"},
      {label:"Live order-book confirmation",points:orderFlowSupport?10:0,detail:orderFlowSupport?"Live bid/ask depth and delta support direction":"Live order-book pressure does not confirm direction"},
      {label:"Volume-profile location",points:direction==="BULLISH"?(last.currentPrice>=last.poc?5:0):direction==="BEARISH"?(last.currentPrice<=last.poc?5:0):0,detail:"Price relative to point of control"},
      {label:"Lower-timeframe agreement",points:lower.every(x=>x.bias===direction)?5:0,detail:"1H and 15M direction agreement"},
    ];
    const evidenceScore = Math.round(evidence.reduce((s,x)=>s+x.points,0));
    const confidence = direction==="NO TRADE" ? Math.min(49,evidenceScore) : Math.min(95,evidenceScore);
    const currentPrice = last.currentPrice;
    const atrProxy = computeAtr(executionCandles) ?? currentPrice*0.001;
    const matchingZone = zones.sort((a,b)=>Math.abs((a.high+a.low)/2-currentPrice)-Math.abs((b.high+b.low)/2-currentPrice))[0];
    const entryMid = matchingZone ? (matchingZone.high+matchingZone.low)/2 : (last.poc>0?last.poc:currentPrice);
    const entryHalf = Math.max(atrProxy*0.08,currentPrice*0.0001);
    const entryLow = Math.min(entryMid-entryHalf,entryMid+entryHalf);
    const entryHigh = Math.max(entryMid-entryHalf,entryMid+entryHalf);
    const stop = direction==="BULLISH" ? Math.min(matchingZone?.low ?? currentPrice-atrProxy, currentPrice-atrProxy*1.2) : direction==="BEARISH" ? Math.max(matchingZone?.high ?? currentPrice+atrProxy,currentPrice+atrProxy*1.2) : 0;
    const riskDistance = direction==="BULLISH" ? Math.max(entryHigh-stop,atrProxy) : direction==="BEARISH" ? Math.max(stop-entryLow,atrProxy) : 0;
    const targetPrice = direction==="BULLISH" ? entryHigh+riskDistance*1.8 : direction==="BEARISH" ? entryLow-riskDistance*1.8 : 0;
    const geometryValid = direction==="BULLISH" ? stop < entryLow && entryLow < entryHigh && entryHigh < targetPrice : direction==="BEARISH" ? targetPrice < entryLow && entryLow < entryHigh && entryHigh < stop : false;
    const validSetup = direction!=="NO TRADE" && aligned>=3 && Number.isFinite(targetPrice) && targetPrice>0 && geometryValid && confidence>=70;
    const verdict = validSetup ? direction : "NO TRADE";
    const timeframeAnalysis = readings.map(x=>({timeframe:x.timeframe,bias:x.bias,reading:`Structure: ${x.structure}. ${x.structureBias}. Delta: ${x.delta.toFixed(2)}. POC: ${x.poc.toFixed(2)}.`}));
    const analysis = {
      verdict,confidence:validSetup?confidence:Math.min(confidence,49),
      thesis:validSetup?`${verdict} setup derived from ${aligned}/4 aligned timeframe readings and ${evidence.filter(x=>x.points>0).length} confirmed evidence categories. This is a rule-based assessment, not a win probability.`:"No trade: the predefined multi-timeframe and evidence thresholds are not satisfied.",
      timeframeAnalysis,
      orderFlow:`ModFlow measured session delta ${last.delta.toFixed(2)}, CVD slope ${last.cvdSlope}, POC ${last.poc.toFixed(2)}, VAH ${last.vah.toFixed(2)} and VAL ${last.val.toFixed(2)}. Order book: ${depth.status}. ${last.validationNotes.join(" ")}`,
      entryZone:validSetup?{low:entryLow,high:entryHigh,reason:matchingZone? `Midpoint of nearest unmitigated ${matchingZone.label} zone.`:"Volume-profile POC reference with ATR-based tolerance."}:{low:0,high:0,reason:"No trade"},
      stopLoss:validSetup?stop:0,
      targets:validSetup?[{label:"TP1 · 1.8R",price:targetPrice,reason:"Deterministic 1.8R target from calculated entry risk."}]:[],
      invalidation:validSetup?`Setup invalidated by a completed candle beyond stop loss ${stop.toFixed(2)} or if the higher-timeframe structure changes against ${verdict}.`:"Wait for at least three of four timeframe readings to align, with valid trade geometry and at least 70 confluence points. Delta Flip, Absorption and live order-book pressure add confirmation but are not mandatory gates.",
      risk:validSetup?"Risk is defined by the calculated stop distance. Position size must be calculated from account risk; this analysis does not prescribe lot size.":"No entry is proposed; do not trade this assessment.",
      executionPlan:validSetup?`Wait for price to revisit ${entryLow.toFixed(2)}–${entryHigh.toFixed(2)} and require the execution timeframe to retain ${verdict} structure before entry.`:"Stand aside until the rule-based conditions align.",
      noTradeReason:validSetup?"":"Fewer than three timeframes aligned, confluence score below 70, or entry/stop/target geometry was invalid.",
      evidence,
      tradeScenarios: {
        buy: { entry: (entryLow + entryHigh) / 2, stopLoss: entryLow - Math.max(atrProxy, entryHigh - entryLow), takeProfit: entryHigh + Math.max(atrProxy, entryHigh - entryLow) * 1.8 },
        sell: { entry: (entryLow + entryHigh) / 2, stopLoss: entryHigh + Math.max(atrProxy, entryHigh - entryLow), takeProfit: entryLow - Math.max(atrProxy, entryHigh - entryLow) * 1.8 },
      },
    };
    return NextResponse.json({ analysis, readings, market:"XAUUSD", source:live.source, dataAgeMs:live.data_age_ms, orderBookStatus:depth.status, generatedAt:new Date().toISOString() }, { headers:{"Cache-Control":"private, no-store"} });
  } catch (error) {
    console.error("Combined screenshot analysis failed:", error);
    return NextResponse.json({ error:error instanceof Error?error.message:"Combined chart analysis failed." }, {status:500});
  }
}
