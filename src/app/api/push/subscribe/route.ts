import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { pushSubscriptions } from "@/db/schema";
import { getActiveUser } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SubscriptionSchema = z.object({
  endpoint: z.string().url().max(2048).refine((value) => new URL(value).protocol === "https:", "Push endpoint must use HTTPS."),
  keys: z.object({
    p256dh: z.string().min(20).max(256),
    auth: z.string().min(10).max(128),
  }),
});

export async function POST(req: NextRequest) {
  try {
    const { user } = await getActiveUser();
    const parsed = SubscriptionSchema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "Invalid push subscription." }, { status: 400 });
    const sub = parsed.data;
    await db.insert(pushSubscriptions).values({
      endpoint: sub.endpoint,
      userId: user.id,
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
      userAgent: req.headers.get("user-agent")?.slice(0, 500) ?? null,
    }).onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { userId: user.id, p256dh: sub.keys.p256dh, auth: sub.keys.auth, userAgent: req.headers.get("user-agent")?.slice(0, 500) ?? null, updatedAt: new Date() },
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Push subscription save failed:", error);
    return NextResponse.json({ error: "Unable to save push subscription." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { user } = await getActiveUser();
    const parsed = z.object({ endpoint: z.string().url().max(2048) }).safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: "Invalid subscription endpoint." }, { status: 400 });
    await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, user.id), eq(pushSubscriptions.endpoint, parsed.data.endpoint)));
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Push subscription removal failed:", error);
    return NextResponse.json({ error: "Unable to remove push subscription." }, { status: 500 });
  }
}
