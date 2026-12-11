import { NextRequest, NextResponse } from "next/server";
import { getActiveUser } from "@/lib/auth";
import { fetchModFlowSignals } from "@/lib/modflow-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 20;

export async function POST(req: NextRequest) {
  try {
    const { user, isAuthenticated } = await getActiveUser();
    if (!isAuthenticated || !user) {
      return NextResponse.json({ error: "Sign in to run AK Gold analysis." }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    if (!body || body.symbol !== "XAUUSD") {
      return NextResponse.json({ error: "This analysis supports XAUUSD only." }, { status: 400 });
    }

    // Read the same authenticated, signed ModFlow snapshot used by live signal delivery.
    // No parallel Freyr scoring, synthetic entry levels, or publishing side effects.
    const snapshot = await fetchModFlowSignals();
    const diagnostics = snapshot.signal_diagnostics;
    const last = diagnostics?.last_decision ?? {};
    const active = snapshot.active_trade;
    const phase = String(active?.phase ?? "").toUpperCase();
    const activePosition = Boolean(active && ["POSITION_OPEN", "BREAK_EVEN", "TRAILING"].includes(phase));

    const now = Date.now();
    const recentEntry = [...snapshot.signals].reverse().find((event) =>
      event.action === "enter" &&
      Number.isFinite(event.timestamp_ms) &&
      event.timestamp_ms <= now + 30_000 &&
      now - event.timestamp_ms <= 10 * 60_000
    ) ?? null;

    const tradeDirection = activePosition
      ? String(active?.direction ?? "").toLowerCase()
      : String(recentEntry?.direction ?? "").toLowerCase();
    const hasConfirmedEntry = tradeDirection === "buy" || tradeDirection === "sell";
    const verdict = hasConfirmedEntry
      ? (tradeDirection === "buy" ? "BULLISH" : "BEARISH")
      : "NO TRADE";

    const reason = typeof last.confirmation_reason === "string"
      ? last.confirmation_reason
      : typeof last.reason === "string"
        ? last.reason.replaceAll("_", " ")
        : "ModFlow has not recorded a qualifying entry decision yet.";

    const location = snapshot.location_map;
    const levels = location?.levels ?? [];
    const nearestLevel = location && levels.length
      ? [...levels].sort((a, b) =>
          Math.abs(a.price - location.current_price) - Math.abs(b.price - location.current_price)
        )[0]
      : null;

    const detectorHits = snapshot.pattern_diagnostics?.detector_hits ?? {};
    const detectedPatterns = Object.entries(detectorHits)
      .filter(([, count]) => typeof count === "number" && count > 0)
      .map(([name, count]) => `${name}: ${count}`)
      .join(", ") || "No pattern detector hits reported in the current diagnostic snapshot.";

    const entry = activePosition
      ? Number(active?.entry_price ?? 0)
      : Number(recentEntry?.entry_price ?? 0);
    const stop = activePosition
      ? Number(active?.stop_loss ?? 0)
      : Number(recentEntry?.suggested_sl ?? 0);
    const target = activePosition
      ? Number(active?.take_profit ?? 0)
      : Number(recentEntry?.suggested_tp ?? 0);
    const rr = activePosition
      ? Number(active?.rr_ratio ?? 0)
      : Number(recentEntry?.risk_reward ?? 0);
    const validLevels = hasConfirmedEntry &&
      [entry, stop, target].every((value) => Number.isFinite(value) && value > 0);

    const decisionStages = [
      {
        timeframe: "LOCATION",
        bias: nearestLevel ? "LEVEL MAPPED" : "NO QUALIFIED LEVEL",
        reading: nearestLevel
          ? `Nearest AK Gold level: ${nearestLevel.level_type} at ${nearestLevel.price.toFixed(2)}. Direction: ${nearestLevel.direction}. Distance from current price: ${Math.abs(nearestLevel.price - location!.current_price).toFixed(2)}.`
          : "No qualified profile level is currently available in ModFlow's location map.",
      },
      {
        timeframe: "FORMATION",
        bias: Object.values(detectorHits).some((count) => typeof count === "number" && count > 0) ? "PATTERNS DETECTED" : "NO PATTERN",
        reading: detectedPatterns,
      },
      {
        timeframe: "CONFIRMATION",
        bias: hasConfirmedEntry ? "CONFIRMED" : "WAIT / VETO",
        reading: hasConfirmedEntry
          ? (recentEntry?.notes || "ModFlow recorded an entry event after its location and order-flow confirmation checks.")
          : reason,
      },
      {
        timeframe: "RISK GATE",
        bias: validLevels ? "LEVELS VALID" : "NO ENTRY LEVELS",
        reading: validLevels
          ? `Engine-defined entry ${entry.toFixed(2)}, stop ${stop.toFixed(2)}, target ${target.toFixed(2)}, RR ${rr.toFixed(2)}R.`
          : "No confirmed entry levels are being presented. Freyr does not calculate replacement levels.",
      },
    ];

    const eventSignals = recentEntry?.signals ?? [];
    const reading = {
      timeframe: "AK GOLD",
      bars: snapshot.pattern_diagnostics?.candles_scanned ?? 0,
      currentPrice: location?.current_price ?? entry ?? 0,
      bias: verdict,
      structure: location?.profile_shape ?? "UNAVAILABLE",
      structureBias: location?.direction ?? "NEUTRAL",
      delta: null,
      poc: location?.poc ?? null,
      vah: location?.vah ?? null,
      val: location?.val ?? null,
      bidPressurePct: null,
      askPressurePct: null,
      hasAggressorVolume: false,
      validationNotes: [],
      levels: levels.map((level) => ({
        label: level.level_type,
        kind: level.level_type,
        price: level.price,
        side: level.direction,
        swept: false,
      })),
      events: [],
      flowEvents: eventSignals.map((signal) => ({
        time: signal.timestamp_ms,
        type: signal.signal_type,
        side: signal.direction === "buy" ? "BULLISH" : "BEARISH",
        price: signal.price_level,
        detail: typeof signal.details?.reason === "string" ? signal.details.reason : signal.signal_type,
      })),
      zones: [],
    };

    const analysis = {
      verdict: validLevels ? verdict : "NO TRADE",
      confidence: hasConfirmedEntry
        ? Math.max(0, Math.min(100, Number(active?.composite_score ?? recentEntry?.composite_score ?? 0)))
        : 0,
      thesis: validLevels
        ? `AK Gold / ModFlow confirmed a ${tradeDirection.toUpperCase()} entry through its live profile-location, pattern, order-flow confirmation and risk checks. Composite score is an engine score, not a probability.`
        : `AK Gold / ModFlow has not confirmed a publishable entry. Current engine decision: ${reason}. Analyze is reading the live signal engine; it does not create or publish a separate trade.`,
      timeframeAnalysis: decisionStages,
      orderFlow: [
        `Engine: ModFlow. Feed: ${snapshot.source}.`,
        `Profile: ${location?.profile_shape ?? "unavailable"}; POC ${location?.poc?.toFixed(2) ?? "—"}; VAH ${location?.vah?.toFixed(2) ?? "—"}; VAL ${location?.val?.toFixed(2) ?? "—"}.`,
        `Order book: ${snapshot.orderbook_fresh ? "FRESH" : "NOT FRESH"}.`,
        `Pattern evidence: ${detectedPatterns}.`,
        `Last decision: ${reason}.`,
        recentEntry?.notes ? `Entry notes: ${recentEntry.notes}.` : "",
      ].filter(Boolean).join(" "),
      entryZone: validLevels
        ? { low: entry, high: entry, reason: "Exact entry price supplied by the ModFlow signal engine." }
        : { low: 0, high: 0, reason: nearestLevel
            ? `Watching mapped ${nearestLevel.level_type} at ${nearestLevel.price.toFixed(2)}; location alone is not entry confirmation.`
            : "No qualified entry location is currently mapped." },
      stopLoss: validLevels ? stop : 0,
      targets: validLevels ? [{ label: "ENGINE TP", price: target, reason: `ModFlow risk model: ${rr.toFixed(2)}R.` }] : [],
      invalidation: validLevels
        ? `Use the ModFlow-defined stop at ${stop.toFixed(2)}. Do not widen or replace the engine's level.`
        : "Wait for price to reach a qualified AK Gold level and for same-direction absorption or delta-flip confirmation. Two completed closes accepted beyond the level can veto the setup.",
      risk: validLevels
        ? "Entry, stop and target are taken directly from ModFlow. Calculate position size from account risk before execution."
        : "No entry is authorized. No substitute stop, target or risk distance has been invented.",
      executionPlan: validLevels
        ? `The ModFlow engine has confirmed the ${tradeDirection.toUpperCase()} entry. Follow the engine-defined levels and normal publishing safeguards.`
        : "Wait for the live ModFlow state machine to confirm the setup. Analyze does not bypass cooldown, active-trade, confirmation or publication gates.",
      noTradeReason: validLevels ? "" : reason,
      tradeScenarios: {
        buy: tradeDirection === "buy" && validLevels
          ? { entry, stopLoss: stop, takeProfit: target }
          : { entry: 0, stopLoss: 0, takeProfit: 0 },
        sell: tradeDirection === "sell" && validLevels
          ? { entry, stopLoss: stop, takeProfit: target }
          : { entry: 0, stopLoss: 0, takeProfit: 0 },
      },
    };

    return NextResponse.json({
      analysis,
      readings: [reading],
      market: "XAUUSD",
      source: snapshot.source,
      dataAgeMs: snapshot.data_age_ms,
      orderBookStatus: snapshot.orderbook_fresh ? "LIVE" : "STALE / UNAVAILABLE",
      generatedAt: new Date().toISOString(),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("AK Gold Analyze request failed:", error);
    return NextResponse.json({
      error: error instanceof Error ? error.message : "AK Gold analysis is unavailable.",
    }, { status: 503 });
  }
}
