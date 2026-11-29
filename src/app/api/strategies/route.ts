import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { journalEntries, signals, strategies } from "@/db/schema";
import { getActiveUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

const DISALLOWED_PATTERN = /\b(2\.618|2\.6\s*math|2\.6\s*fib|2\.6\s*strat|fib\s*2\.6)/i;

const CreateStrategySchema = z.object({
  name: z.string().min(3).max(100),
  description: z.string().min(6).max(600),
  instrument: z.string().min(2).max(12).default("XAUUSD"),
  htfTimeframe: z.enum(["15m", "1h", "4h", "1d"]).default("1h"),
  ltfTimeframe: z.enum(["5m", "15m", "1h"]).default("15m"),
  executionTimeframe: z.enum(["3m", "5m", "15m"]).default("5m"),
  directionBias: z.enum(["BOTH", "BUY_ONLY", "SELL_ONLY"]).default("BOTH"),
  indicators: z.array(z.string().min(1)).min(1).max(10),
  confirmationsRequired: z.number().int().min(2).max(6).default(3),
  minConfidence: z.number().int().min(50).max(92).default(65),
  minRiskReward: z.number().min(1.2).max(8).default(2.0),
  sessionFilters: z.array(z.enum(["Asian", "London", "New York"])).min(1),
  isActive: z.boolean().default(false), // safest default: test strategy before signal publishing
  rules: z.object({
    entryConditions: z.array(z.string().min(2)).min(1),
    exitConditions: z.array(z.string().min(2)).min(1),
    confirmations: z.array(z.string().min(2)).min(1),
    invalidationConditions: z.array(z.string().min(2)).min(1),
    logicType: z
      .enum([
        "liquidity_sweep_bos",
        "ob_cvd_confluence",
        "session_range_reversal",
        "fvg_absorption_pullback",
        "custom_structure",
      ])
      .default("custom_structure"),
    slAtrMultiple: z.number().min(0.5).max(5).default(1.4),
    tpRiskMultiple: z.number().min(1.2).max(6).default(2.2),
    emaFast: z.number().int().min(5).max(34).default(12),
    emaSlow: z.number().int().min(15).max(100).default(30),
    requireOrderFlow: z.boolean().default(true),
    requireLiquiditySweep: z.boolean().default(false),
    requireStructureShift: z.boolean().default(true),
  }),
});

export async function GET() {
  try {
    const { user } = await getActiveUser();
    const existingStrategies = await db.select({ name: strategies.name }).from(strategies).where(eq(strategies.userId, user.id));
    const existingNames = new Set(existingStrategies.map((item) => item.name));
    const builtIns = [
      {
        name: "London Sweep & BOS Continuation",
        description: "London and New York session setup: sweep prior liquidity, reclaim the level, then confirm a structural break with EMA and directional delta alignment.",
        indicators: ["Session High/Low", "Liquidity Sweep", "Market Structure (BOS/CHoCH)", "EMA 20/50", "ModFlow Volume Delta"],
        minRiskReward: 1.8,
        rules: {
          entryConditions: ["Sweep a recent session high or low and close back through the level.", "Require a confirming BOS close in the reversal direction.", "Require EMA and directional delta alignment."],
          exitConditions: ["Stop beyond the sweep extreme with ATR buffer.", "Target opposing liquidity with a minimum 1.8R."],
          confirmations: ["London or New York session.", "Confirmed liquidity sweep and BOS.", "EMA trend and delta agree."],
          invalidationConditions: ["Price closes beyond the sweep extreme.", "Delta contradicts the proposed direction."],
          logicType: "liquidity_sweep_bos" as const, slAtrMultiple: 1.4, tpRiskMultiple: 1.8,
          emaFast: 12, emaSlow: 30, requireOrderFlow: true, requireLiquiditySweep: true, requireStructureShift: true,
        },
      },
      {
        name: "Session Range Liquidity Reversal",
        description: "Reverses a decisive sweep of the established session range when price reclaims the boundary and directional delta confirms the rejection.",
        indicators: ["Session High/Low", "Liquidity Sweep", "ModFlow Volume Delta", "ATR Volatility"],
        minRiskReward: 1.8,
        rules: {
          entryConditions: ["Sweep the established session range high or low.", "Close back inside the range with a directional rejection candle.", "Confirm with matching delta."],
          exitConditions: ["Stop beyond the sweep extreme with ATR buffer.", "Target the opposite side of the range or next liquidity pool."],
          confirmations: ["London or New York session.", "Range boundary sweep and reclaim.", "Directional candle and delta confirmation."],
          invalidationConditions: ["Price accepts outside the swept range boundary.", "Delta loses directional confirmation."],
          logicType: "session_range_reversal" as const, slAtrMultiple: 1.4, tpRiskMultiple: 1.8,
          emaFast: 12, emaSlow: 30, requireOrderFlow: true, requireLiquiditySweep: true, requireStructureShift: false,
        },
      },
      {
        name: "M15 FVG + ModFlow Absorption Pullback",
        description: "Trades a 15-minute fair-value-gap mitigation only when the pullback shows aligned wick and relative-volume absorption evidence. OHLCV is a proxy, not direct order-book proof.",
        indicators: ["Fair Value Gaps", "ModFlow Absorption", "ModFlow Volume Delta", "EMA 20/50"],
        minRiskReward: 1.8,
        rules: {
          entryConditions: ["Identify a valid M15 fair-value gap in the EMA trend direction.", "Wait for price to mitigate the gap.", "Require aligned rejection wick and elevated relative volume as an absorption proxy."],
          exitConditions: ["Stop beyond the FVG invalidation point with ATR buffer.", "Target next opposing liquidity with a minimum 1.8R."],
          confirmations: ["London or New York session.", "M15 FVG mitigation.", "EMA alignment and volume/wick absorption proxy."],
          invalidationConditions: ["A candle closes through the far edge of the FVG.", "Absorption proxy or trend alignment disappears."],
          logicType: "fvg_absorption_pullback" as const, slAtrMultiple: 1.4, tpRiskMultiple: 1.8,
          emaFast: 12, emaSlow: 30, requireOrderFlow: true, requireLiquiditySweep: false, requireStructureShift: false,
        },
      },
    ];
    for (const builtIn of builtIns) {
      if (existingNames.has(builtIn.name)) continue;
      await db.insert(strategies).values({
        userId: user.id, name: builtIn.name, description: builtIn.description, instrument: "XAUUSD",
        htfTimeframe: "1h", ltfTimeframe: "15m", executionTimeframe: "5m", directionBias: "BOTH",
        indicators: builtIn.indicators, rules: builtIn.rules, confirmationsRequired: 3,
        minConfidence: 70, minRiskReward: builtIn.minRiskReward, sessionFilters: ["London", "New York"],
        isActive: false, isTested: false,
      });
    }
    const [list, journal, sigs] = await Promise.all([
      db
        .select()
        .from(strategies)
        .where(eq(strategies.userId, user.id))
        .orderBy(desc(strategies.isActive), desc(strategies.updatedAt)),
      db.select().from(journalEntries).where(eq(journalEntries.userId, user.id)),
      db.select().from(signals).where(eq(signals.userId, user.id)),
    ]);

    // Keep the active playbook focused on the three requested institutional setups.
    // The legacy NY OB record remains stored so historical signals keep their strategy reference.
    const playbookOrder = [
      "London Sweep & BOS Continuation",
      "Session Range Liquidity Reversal",
      "M15 FVG + ModFlow Absorption Pullback",
    ];
    const visibleList = list
      .filter((strategy) => strategy.name !== "NY Order Block + CVD Confluence")
      .sort((a, b) => {
        const aOrder = playbookOrder.indexOf(a.name);
        const bOrder = playbookOrder.indexOf(b.name);
        if (aOrder >= 0 && bOrder >= 0) return aOrder - bOrder;
        if (aOrder >= 0) return -1;
        if (bOrder >= 0) return 1;
        return 0;
      });
    const enriched = visibleList.map((st) => {
      const trades = journal.filter((j) => j.strategyId === st.id || j.strategyName === st.name);
      const wins = trades.filter((t) => t.outcome === "WIN");
      const netPnl = trades.reduce((a, b) => a + b.pnlAmount, 0);
      const stratSignals = sigs.filter((s) => s.strategyId === st.id || s.strategyName === st.name);
      return {
        ...st,
        performance: {
          journalTrades: trades.length,
          winRate: trades.length > 0 ? Number(((wins.length / trades.length) * 100).toFixed(1)) : null,
          netPnl: Number(netPnl.toFixed(2)),
          signalCount: stratSignals.length,
        },
      };
    });

    return NextResponse.json({ strategies: enriched });
  } catch (err) {
    console.error("Strategies GET error:", err);
    return NextResponse.json({ error: "Failed to load strategies" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const { user } = await getActiveUser();
    const raw = await req.json();
    const parsed = CreateStrategySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid strategy definition" },
        { status: 400 }
      );
    }

    const d = parsed.data;
    const blob = `${d.name} ${d.description} ${d.indicators.join(" ")} ${d.rules.entryConditions.join(" ")}`;
    if (DISALLOWED_PATTERN.test(blob)) {
      return NextResponse.json(
        { error: "2.6 / 2.618 mathematical extension logic has been permanently removed from FREYR." },
        { status: 400 }
      );
    }

    const [created] = await db
      .insert(strategies)
      .values({
        userId: user.id,
        name: d.name.trim(),
        description: d.description.trim(),
        instrument: d.instrument.toUpperCase(),
        htfTimeframe: d.htfTimeframe,
        ltfTimeframe: d.ltfTimeframe,
        executionTimeframe: d.executionTimeframe,
        directionBias: d.directionBias,
        indicators: d.indicators,
        rules: d.rules,
        confirmationsRequired: d.confirmationsRequired,
        minConfidence: d.minConfidence,
        minRiskReward: d.minRiskReward,
        sessionFilters: d.sessionFilters,
        isActive: d.isActive,
        isTested: false,
      })
      .returning();

    return NextResponse.json({ strategy: created }, { status: 201 });
  } catch (err) {
    console.error("Strategies POST error:", err);
    return NextResponse.json({ error: "Unable to create strategy" }, { status: 500 });
  }
}
