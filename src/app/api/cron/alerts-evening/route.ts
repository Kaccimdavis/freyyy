import type { NextRequest } from "next/server";
import { GET as runAlertDelivery } from "../alerts/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  console.info("Weekly report fallback schedule started", { slot: "evening" });
  return runAlertDelivery(request);
}
