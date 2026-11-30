import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function POST() {
  return NextResponse.json({
    error: "Freyr strategy-reversal research has been retired. Strategy research belongs to ModFlow.",
    engine: "modflow",
  }, { status: 410 });
}
