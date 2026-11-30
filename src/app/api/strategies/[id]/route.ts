import { NextResponse } from "next/server";
import { getActiveUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function PATCH() {
  try {
    await getActiveUser();
    return NextResponse.json({ error: "Freyr strategy editing has been retired. ModFlow owns strategies." }, { status: 410 });
  } catch (err) {
    console.error("Strategy update request failed:", err);
    return NextResponse.json({ error: "Unable to authenticate request" }, { status: 500 });
  }
}

export async function DELETE() {
  try {
    await getActiveUser();
    return NextResponse.json({ error: "Freyr strategy deletion is disabled during the ModFlow migration." }, { status: 410 });
  } catch (err) {
    console.error("Strategy deletion request failed:", err);
    return NextResponse.json({ error: "Unable to authenticate request" }, { status: 500 });
  }
}
