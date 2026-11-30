import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    error: "Liquidity and market-structure analysis is now owned by ModFlow.",
    engine: "modflow",
  }, { status: 410 });
}
