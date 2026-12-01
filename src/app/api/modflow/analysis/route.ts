import { NextResponse } from "next/server";
import { getActiveUser } from "@/lib/auth";
import { fetchModFlowAnalysisMarketData } from "@/lib/modflow-client";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await getActiveUser();
    const snapshot = await fetchModFlowAnalysisMarketData();
    return NextResponse.json({
      symbol: snapshot.symbol,
      providerSymbol: snapshot.provider_symbol,
      source: snapshot.source,
      observedAt: snapshot.observed_at,
      dataAgeMs: snapshot.data_age_ms,
      indicators: snapshot.indicators,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("ModFlow indicators unavailable:", error);
    return NextResponse.json({
      error: "ModFlow indicators are unavailable or market data is stale.",
    }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
}
