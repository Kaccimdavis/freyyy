import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { chartAnalysisArchives } from "@/db/schema";
import { getActiveUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  try {
    const { user, isAuthenticated } = await getActiveUser();
    if (!isAuthenticated || !user) return NextResponse.json({ error: "Sign in to open saved chart analyses." }, { status: 401 });
    const id = Number((await params).id);
    if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "Saved analysis not found." }, { status: 404 });
    const [archive] = await db.select().from(chartAnalysisArchives)
      .where(and(eq(chartAnalysisArchives.id, id), eq(chartAnalysisArchives.userId, user.id))).limit(1);
    if (!archive) return NextResponse.json({ error: "Saved analysis not found." }, { status: 404 });
    return NextResponse.json({ archive }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Chart archive record failed:", error);
    return NextResponse.json({ error: "Unable to open this saved analysis." }, { status: 500 });
  }
}
