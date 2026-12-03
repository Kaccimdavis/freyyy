import { NextRequest, NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { chartAnalysisArchives } from "@/db/schema";
import { getActiveUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { user, isAuthenticated } = await getActiveUser();
    if (!isAuthenticated || !user) return NextResponse.json({ error: "Sign in to view saved chart analyses." }, { status: 401 });
    const history = await db.select({
      id: chartAnalysisArchives.id,
      symbol: chartAnalysisArchives.symbol,
      timeframes: chartAnalysisArchives.timeframes,
      createdAt: chartAnalysisArchives.createdAt,
    }).from(chartAnalysisArchives).where(eq(chartAnalysisArchives.userId, user.id))
      .orderBy(desc(chartAnalysisArchives.createdAt), desc(chartAnalysisArchives.id)).limit(60);
    return NextResponse.json({ history }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Chart archive list failed:", error);
    return NextResponse.json({ error: "Unable to load saved chart analyses." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { user, isAuthenticated } = await getActiveUser();
    if (!isAuthenticated || !user) return NextResponse.json({ error: "Sign in to save chart analyses." }, { status: 401 });
    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > 13_500_000) return NextResponse.json({ error: "The chart archive upload is too large." }, { status: 413 });
    const body = await request.json().catch(() => null) as {
      symbol?: string;
      charts?: Array<{ timeframe?: string; name?: string; imageDataUrl?: string }>;
      result?: Record<string, unknown>;
    } | null;
    if (!body || body.symbol !== "XAUUSD" || !Array.isArray(body.charts) || body.charts.length !== 4 ||
      !body.result || typeof body.result !== "object") {
      return NextResponse.json({ error: "Invalid chart analysis archive payload." }, { status: 400 });
    }
    const validCharts = body.charts.every((chart) =>
      typeof chart.timeframe === "string" && ["4h", "1h", "15m", "5m"].includes(chart.timeframe) &&
      typeof chart.name === "string" && typeof chart.imageDataUrl === "string" &&
      /^data:image\/(webp|png|jpeg);base64,/.test(chart.imageDataUrl) && chart.imageDataUrl.length <= 1_200_000);
    if (!validCharts || new Set(body.charts.map((chart) => chart.timeframe)).size !== 4) {
      return NextResponse.json({ error: "Archive requires four valid chart screenshots with unique timeframes." }, { status: 400 });
    }
    const [saved] = await db.insert(chartAnalysisArchives).values({
      userId: user.id,
      symbol: body.symbol,
      timeframes: body.charts.map((chart) => chart.timeframe as string),
      charts: body.charts.map((chart) => ({
        timeframe: chart.timeframe as string,
        name: chart.name as string,
        imageDataUrl: chart.imageDataUrl as string,
      })),
      result: body.result,
    }).returning({ id: chartAnalysisArchives.id, createdAt: chartAnalysisArchives.createdAt });
    return NextResponse.json({ saved }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Chart archive save failed:", error);
    return NextResponse.json({ error: "Unable to save this chart analysis." }, { status: 500 });
  }
}
