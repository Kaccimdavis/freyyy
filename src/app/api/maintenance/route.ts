import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { publishScheduledPredictions, settleNewsPredictions } from "@/lib/news-predictions";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const secret = process.env.FREYR_CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const actual = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    await publishScheduledPredictions();
    await settleNewsPredictions();
    return NextResponse.json({
      ok: true,
      newsPredictions: true,
      signalLifecycleManagedBy: "modflow",
    });
  } catch (err) {
    console.error("News prediction maintenance failed:", err);
    return NextResponse.json({ error: "Maintenance pass failed" }, { status: 500 });
  }
}
