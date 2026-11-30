import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    error: "The in-app duplicate ModFlow implementation has been retired. Connect to the hosted ModFlow engine.",
    engine: "modflow",
  }, { status: 410 });
}
