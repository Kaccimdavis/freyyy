import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { backtestRuns } from "@/db/schema";
import { getActiveUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { user } = await getActiveUser();
    const runs = await db.select().from(backtestRuns)
      .where(eq(backtestRuns.userId, user.id))
      .orderBy(desc(backtestRuns.createdAt))
      .limit(20);
    return NextResponse.json({
      runs,
      strategies: [],
      engine: "modflow",
      message: "Historical Freyr backtests are read-only. New strategy testing belongs to ModFlow.",
    });
  } catch (err) {
    console.error("Backtest history read failed:", err);
    return NextResponse.json({ error: "Failed to load backtest records" }, { status: 500 });
  }
}

export async function POST() {
  return NextResponse.json({
    error: "Freyr's built-in strategy backtester has been retired. ModFlow owns strategy research and testing.",
    engine: "modflow",
  }, { status: 410 });
}
