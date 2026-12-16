import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { alerts, signals } from "@/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const supplied = req.headers.get("authorization")?.replace(/^Bearer\\s+/i, "") ?? "";
  if (!secret || !supplied) return false;
  const a = Buffer.from(secret);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let body: unknown;
  try { body = await req.json(); } catch { body = null; }
  if (!body || typeof body !== "object" ||
      (body as { confirm?: string }).confirm !== "RESET_ALL_SIGNAL_DATA") {
    return NextResponse.json({ error: "Explicit reset confirmation required" }, { status: 400 });
  }

  try {
    const result = await db.transaction(async (tx) => {
      const removedSignals = await tx.delete(signals).returning({ id: signals.id });
      // These are signal lifecycle notifications only. Foreign-key cascade removes
      // their push-delivery rows. News predictions, journal entries, users and settings remain.
      const removedAlerts = await tx.delete(alerts)
        .where(inArray(alerts.category, ["SIGNAL", "SL_TP", "MILESTONE", "INVALIDATION"]))
        .returning({ id: alerts.id });
      return { signals: removedSignals.length, alerts: removedAlerts.length };
    });
    return NextResponse.json({ ok: true, reset: result });
  } catch (error) {
    console.error("Freyr signal reset failed:", error);
    return NextResponse.json({ error: "Signal reset failed" }, { status: 500 });
  }
}
