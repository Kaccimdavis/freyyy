import { NextResponse } from "next/server";
import { getActiveUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Legacy Freyr automation controls are retired.
 * ModFlow owns scanning, strategy decisions and trade lifecycle; Freyr only projects
 * authenticated ModFlow events and delivers the user's notification preferences.
 */
export async function GET() {
  try {
    await getActiveUser();
    return NextResponse.json({
      engine: "modflow",
      signalScanning: "managed_by_modflow",
      strategyRules: [],
      tradeManagement: "managed_by_modflow",
      brokerExecution: "disabled",
      controls: "read_only",
    });
  } catch (err) {
    console.error("Automation status request failed:", err);
    return NextResponse.json({ error: "Unable to authenticate request" }, { status: 401 });
  }
}

export async function POST() {
  try {
    await getActiveUser();
    return NextResponse.json({
      error: "Freyr automation controls have been retired. ModFlow owns signal scanning and trade management.",
      engine: "modflow",
    }, { status: 410 });
  } catch (err) {
    console.error("Legacy automation action rejected:", err);
    return NextResponse.json({ error: "Unable to authenticate request" }, { status: 401 });
  }
}
