import { NextResponse } from "next/server";
import { getActiveUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await getActiveUser();
    return NextResponse.json({ strategies: [], engine: "modflow" });
  } catch (err) {
    console.error("Strategy list request failed:", err);
    return NextResponse.json({ error: "Unable to authenticate request" }, { status: 500 });
  }
}

export async function POST() {
  return NextResponse.json({ error: "Freyr strategy creation has been retired. ModFlow owns strategies." }, { status: 410 });
}
