import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { alerts } from "@/db/schema";
import { AuthenticationRequiredError, getActiveUser } from "@/lib/auth";
import AuthGate from "@/components/AuthGate";
import type { Timeframe } from "@/lib/market-data";
import type { AppearanceMode } from "@/db/schema";
import { FreyrShell } from "@/components/FreyrShell";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  let timezone = "UTC";
  let defaultSymbol = "XAUUSD";
  let defaultTimeframe: Timeframe = "15m";
  let hollowCandles = false;
  let userName = "Freyr Principal Desk";
  let unreadAlerts = 0;
  let goldPrice: number | null = null;
  let goldStatus = "";
  let appearance: AppearanceMode = "dark";
  let useDeviceAppearance = true;

  let authenticated;
  try {
    authenticated = await getActiveUser();
  } catch (err) {
    // Treat every missing/expired/invalid session as an unauthenticated visit.
    // The name check also covers duplicate module instances where instanceof can fail.
    if (err instanceof AuthenticationRequiredError || (err instanceof Error && err.name === "AuthenticationRequiredError")) {
      return <AuthGate />;
    }
    throw err;
  }

  try {
    const { user, isAuthenticated } = authenticated;
    timezone = user.timezone || "UTC";
    defaultSymbol = user.defaultSymbol || "XAUUSD";
    defaultTimeframe = (user.defaultTimeframe as Timeframe) || "15m";
    hollowCandles = user.chartPrefs?.candleStyle === "hollow";
    userName = user.name || "Freyr Principal Desk";
    useDeviceAppearance = !isAuthenticated;
    if (isAuthenticated && (user.appearance === "light" || user.appearance === "system")) appearance = user.appearance;

    const unreadRows = await db
      .select({ id: alerts.id })
      .from(alerts)
      .where(and(eq(alerts.userId, user.id), eq(alerts.isRead, false)));
    unreadAlerts = unreadRows.length;
  } catch (err) {
    console.error("Initial page bootstrap warning:", err);
  }

  return (
    <FreyrShell
      initialTimezone={timezone}
      initialSymbol={defaultSymbol}
      initialTimeframe={defaultTimeframe}
      initialHollowCandles={hollowCandles}
      initialUserName={userName}
      initialUnreadAlerts={unreadAlerts}
      initialGoldPrice={goldPrice}
      initialGoldStatus={goldStatus}
      initialAppearance={appearance}
      useDeviceAppearance={useDeviceAppearance}
    />
  );
}
