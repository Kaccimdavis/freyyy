import { NextResponse } from "next/server";
import { getActiveUser } from "@/lib/auth";
import { fetchModFlowSignals } from "@/lib/modflow-client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 20;

export async function GET() {
  try {
    const { user, isAuthenticated } = await getActiveUser();
    if (!isAuthenticated || !user) {
      return NextResponse.json({ error: "Sign in to analyze the live market." }, { status: 401 });
    }
    const snapshot = await fetchModFlowSignals();
    const diagnostics = snapshot.signal_diagnostics;
    const last = diagnostics?.last_decision ?? {};
    const reason = typeof last.reason === "string" ? last.reason : "no_candidate";
    const active = snapshot.active_trade;
    const enter = [...snapshot.signals].reverse().find((event) =>
      event.action === "enter" && Date.now() - event.timestamp_ms <= 10 * 60_000
    );
    const waitReasons = new Set([
      "level_confirmation_wait", "cooldown", "vwap_flow_unconfirmed",
      "vwap_missing_profile_levels", "vwap_no_nearby_level", "vwap_level_direction_mismatch",
      "missing_profile_levels", "no_nearby_level", "level_direction_mismatch",
      "score_below_threshold", "no_valid_structural_target",
    ]);
    const decision = active ? "ACTIVE_TRADE" : enter ? "CONFIRM" :
      reason === "level_confirmation_veto" ? "VETO" :
      waitReasons.has(reason) ? "WAIT" : "NO_SETUP";
    return NextResponse.json({
      engine: "ModFlow",
      symbol: "XAUUSD",
      source: snapshot.source,
      dataAgeMs: snapshot.data_age_ms,
      observedAt: snapshot.observed_at,
      decision,
      decisionReason: typeof last.confirmation_reason === "string" ? last.confirmation_reason :
        typeof last.reason === "string" ? last.reason.replaceAll("_", " ") : "No qualifying entry candidate has been recorded.",
      lastDecision: last,
      decisionCounts: diagnostics?.decision_counts ?? {},
      thresholds: diagnostics?.thresholds ?? {},
      locationMap: snapshot.location_map ?? null,
      activeTrade: active,
      confirmedSignal: enter ?? null,
      marketDataClassification: snapshot.market_data_classification ?? null,
      generatedAt: new Date().toISOString(),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Unified ModFlow analysis failed:", error);
    return NextResponse.json({
      error: error instanceof Error ? error.message : "ModFlow analysis is unavailable.",
    }, { status: 503 });
  }
}
