import { NextResponse } from "next/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { alerts, journalEntries, riskConfigs, signals } from "@/db/schema";
import { getActiveUser } from "@/lib/auth";
import {
  fetchAllQuotes,
  fetchCandles,
  fetchEconomicCalendar,
  fetchOrderBook,
  getActiveSessions,
  getFeedHealth,
} from "@/lib/market-data";
import { fetchModFlowSignals } from "@/lib/modflow-client";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { user } = await getActiveUser();
    const [
      quotesRes,
      goldM15,
      goldBook,
      calendarRes,
      activeSignals,
      recentAlerts,
      riskRows,
      journals,
      modflowSnapshot,
    ] = await Promise.all([
      fetchAllQuotes(),
      fetchCandles("XAUUSD", "15m"),
      fetchOrderBook("XAUUSD"),
      fetchEconomicCalendar(),
      db.select().from(signals)
        .where(and(eq(signals.userId, user.id), inArray(signals.status, ["PENDING", "ACTIVE", "TP1_REACHED"])))
        .orderBy(desc(signals.publishedAt))
        .limit(5),
      db.select().from(alerts).where(eq(alerts.userId, user.id))
        .orderBy(desc(alerts.createdAt)).limit(8),
      db.select().from(riskConfigs).where(eq(riskConfigs.userId, user.id)).limit(1),
      db.select().from(journalEntries).where(eq(journalEntries.userId, user.id))
        .orderBy(desc(journalEntries.tradedAt)).limit(50),
      fetchModFlowSignals().catch((error) => {
        console.error("ModFlow overview unavailable:", error);
        return null;
      }),
    ]);

    const goldQuote = quotesRes.quotes.find((q) => q.symbol === "XAUUSD") ?? quotesRes.quotes[0];
    const latestModFlowEvent = modflowSnapshot?.signals.filter((event) => event.action === "enter").at(-1) ?? null;
    const activeTrade = modflowSnapshot?.active_trade ?? null;
    const aiDirection = String(activeTrade?.direction ?? latestModFlowEvent?.direction ?? "neutral").toUpperCase();
    const aiEntry = Number(activeTrade?.entry_price ?? latestModFlowEvent?.entry_price ?? 0);
    const aiStop = Number(activeTrade?.stop_loss ?? latestModFlowEvent?.suggested_sl ?? 0);
    const aiTarget = Number(activeTrade?.take_profit ?? latestModFlowEvent?.suggested_tp ?? 0);
    const aiConfidence = Number(latestModFlowEvent?.composite_score ?? 0);

    const now = Date.now();
    const upcomingEvents = calendarRes.events
      .filter((event) => event.timestamp >= now - 30 * 60_000 && (event.impact === "High" || (event.isGoldSensitive && event.impact === "Medium")))
      .slice(0, 6);

    const totalTrades = journals.length;
    const wins = journals.filter((entry) => entry.outcome === "WIN");
    const losses = journals.filter((entry) => entry.outcome === "LOSS");
    const winRate = totalTrades > 0 ? Number(((wins.length / totalTrades) * 100).toFixed(1)) : 0;
    const netPnl = Number(journals.reduce((sum, entry) => sum + entry.pnlAmount, 0).toFixed(2));
    const todayIso = new Date().toISOString().slice(0, 10);
    const todayEntries = journals.filter((entry) => new Date(entry.tradedAt).toISOString().slice(0, 10) === todayIso);
    const todayPnl = Number(todayEntries.reduce((sum, entry) => sum + entry.pnlAmount, 0).toFixed(2));

    const risk = riskRows[0] ?? null;
    const liveBalance = risk?.accountBalance ?? user.accountBalance;
    const liveEquity = Number((liveBalance + netPnl).toFixed(2));

    return NextResponse.json({
      timestamp: new Date().toISOString(),
      gold: {
        quote: goldQuote,
        candles: goldM15.candles.slice(-80),
        candlesStatus: goldM15.status,
        candlesSource: goldM15.source,
        atr15: null,
        volatilityPct: null,
        volatilityState: "Managed by ModFlow",
        spread: goldBook.spread,
        spreadBps: Number(goldBook.spreadBps.toFixed(2)),
        bookStatus: goldBook.status,
      },
      ticker: quotesRes.quotes.filter((quote) =>
        ["XAUUSD", "DXY", "EURUSD", "US500", "NAS100", "BTCUSD"].includes(quote.symbol)
      ),
      sessions: getActiveSessions(),
      ai: {
        direction: aiDirection,
        setupState: activeTrade && ["position_open", "break_even", "trailing"].includes(String(activeTrade.phase)) ? "VALID" : latestModFlowEvent ? "VALID" : "WATCHLIST",
        confidenceScore: aiConfidence,
        briefing: latestModFlowEvent?.notes ?? "ModFlow is scanning for qualified gold setups.",
        setupExplanation: latestModFlowEvent?.notes ?? "No new ModFlow decision is available.",
        h1Bias: "MODFLOW",
        m15Structure: "MODFLOW",
        m5Execution: "MODFLOW",
        confirmationsCount: latestModFlowEvent?.signals.length ?? 0,
        entryPrice: aiEntry,
        stopLoss: aiStop,
        takeProfit: aiTarget,
        riskReward: Number(activeTrade?.rr_ratio ?? latestModFlowEvent?.risk_reward ?? 0),
        dataStatus: modflowSnapshot ? "LIVE" : "UNAVAILABLE",
      },
      modflow: {
        status: modflowSnapshot ? "LIVE" : "UNAVAILABLE",
        bias: aiDirection,
        setupConfirmation: latestModFlowEvent?.action ?? "NEUTRAL",
        confirmationText: latestModFlowEvent?.notes ?? "ModFlow service unavailable or no decisions recorded.",
        currentTrade: activeTrade,
        recentEvents: modflowSnapshot?.signals ?? [],
        dataAgeMs: modflowSnapshot?.data_age_ms ?? null,
        source: modflowSnapshot?.source ?? null,
      },
      liquidity: {
        trend: "Managed by ModFlow",
        condition: "Managed by ModFlow",
        structureBias: "Managed by ModFlow",
        nearestBsl: null,
        nearestSsl: null,
        pdh: null,
        pdl: null,
        sessions: [],
        lastEvent: null,
        counts: { bullish: 0, bearish: 0 },
        keyLevels: [],
        zones: [],
      },
      signals: activeSignals,
      calendar: {
        events: upcomingEvents,
        status: calendarRes.status,
        source: calendarRes.source,
        fetchedAt: calendarRes.fetchedAt,
        error: calendarRes.error ?? null,
      },
      account: {
        balance: liveBalance,
        equity: liveEquity,
        netPnl,
        todayPnl,
        todayTrades: todayEntries.length,
        totalTrades,
        wins: wins.length,
        losses: losses.length,
        winRate,
        riskPerTradePct: risk?.riskPerTradePct ?? 0.75,
        maxDailyLossPct: risk?.maxDailyLossPct ?? 2.0,
        maxDrawdownPct: risk?.maxDrawdownPct ?? 6.0,
        openExposurePct: risk?.openExposurePct ?? 0.75,
        brokerConfigured: Boolean(user.brokerConfig?.connected),
        brokerProvider: user.brokerConfig?.provider ?? "Manual only",
      },
      alerts: recentAlerts,
      widgets: user.dashboardWidgets,
      timezone: user.timezone,
      feeds: getFeedHealth(),
    });
  } catch (err) {
    console.error("Overview API error:", err);
    return NextResponse.json({ error: "Unable to load command center overview" }, { status: 500 });
  }
}
