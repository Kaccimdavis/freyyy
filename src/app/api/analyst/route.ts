import { NextRequest, NextResponse } from "next/server";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { aiAnalyses } from "@/db/schema";
import { getActiveUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const { user, isAuthenticated } = await getActiveUser();
    const params = req.nextUrl.searchParams;
    const requestedLimit = Number(params.get("historyLimit") ?? "30");
    const historyLimit = Number.isSafeInteger(requestedLimit) ? Math.min(60, Math.max(5, requestedLimit)) : 30;
    const historySymbol = (params.get("historySymbol") ?? "ALL").toUpperCase();
    const scope = and(eq(aiAnalyses.userId, user.id), isAuthenticated ? undefined : isNull(aiAnalyses.chartScreenshot));
    const where = and(scope, historySymbol !== "ALL" ? eq(aiAnalyses.symbol, historySymbol) : undefined);
    const [history, [total]] = await Promise.all([
      db.select({
        id: aiAnalyses.id,
        symbol: aiAnalyses.symbol,
        timeframes: aiAnalyses.timeframes,
        direction: aiAnalyses.direction,
        setupState: aiAnalyses.setupState,
        confidenceScore: aiAnalyses.confidenceScore,
        createdAt: aiAnalyses.createdAt,
      }).from(aiAnalyses).where(where).orderBy(desc(aiAnalyses.createdAt), desc(aiAnalyses.id)).limit(historyLimit),
      db.select({ value: count() }).from(aiAnalyses).where(scope),
    ]);
    return NextResponse.json({
      current: null,
      live: null,
      history,
      historyTotal: total.value,
      engine: "modflow",
      message: "Live analysis is owned by ModFlow. Freyr only retains historical records.",
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (err) {
    console.error("Analysis archive failed:", err);
    return NextResponse.json({ error: "Unable to load analyses." }, { status: 500 });
  }
}

export async function POST(_req: NextRequest) {
  return NextResponse.json({
    error: "Freyr no longer runs its own analysis or strategy calculations. ModFlow is the sole analysis engine.",
    engine: "modflow",
  }, { status: 410 });
}
