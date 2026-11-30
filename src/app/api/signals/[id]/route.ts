import { NextResponse } from "next/server";
import { getActiveUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function PATCH() {
  try {
    await getActiveUser();
    return NextResponse.json({
      error: "Signal status and trade lifecycle are controlled exclusively by ModFlow.",
      engine: "modflow",
    }, { status: 410 });
  } catch (err) {
    console.error("Signal lifecycle request failed:", err);
    return NextResponse.json({ error: "Unable to authenticate signal lifecycle request" }, { status: 500 });
  }
}
