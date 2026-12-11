import { NextResponse } from "next/server";
import { getActiveUser } from "@/lib/auth";
import { fetchModFlowSignals } from "@/lib/modflow-client";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await getActiveUser();
    const snapshot = await fetchModFlowSignals();
    return NextResponse.json({
      engine: snapshot.engine,
      status: "LIVE",
      symbol: snapshot.symbol,
      source: snapshot.source,
      webhookConfigured: snapshot.webhook_configured,
      observedAt: new Date(snapshot.observed_at).toISOString(),
      dataAgeMs: snapshot.data_age_ms,
      activeTrade: snapshot.active_trade,
      signals: snapshot.signals,
      signalDiagnostics: snapshot.signal_diagnostics ?? null,
      patternDiagnostics: snapshot.pattern_diagnostics ?? null,
      profileDiagnostics: snapshot.profile_diagnostics ?? null,
      locationMap: snapshot.location_map ?? null,
      marketDataClassification: snapshot.market_data_classification ?? null,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Hosted ModFlow status unavailable:", error);
    return NextResponse.json({
      engine: "modflow",
      status: "UNAVAILABLE",
      error: "ModFlow is offline, unconfigured, or returning stale market data. Signal publication is blocked.",
    }, { status: 503 });
  }
}
