import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json({
    canSave: false,
    visionAvailable: false,
    engine: "modflow",
    message: "Freyr chart and technical analysis have been retired. ModFlow owns market analysis.",
  }, { status: 410 });
}

export async function POST() {
  return NextResponse.json({
    error: "Freyr no longer performs screenshot-based technical analysis. ModFlow is the sole analysis engine.",
    engine: "modflow",
  }, { status: 410 });
}
