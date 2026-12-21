import { and, asc, desc, eq, gt, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { newsPredictions, systemState } from "@/db/schema";
import { fetchEconomicCalendar, type EconomicCalendarResult, type EconomicEvent } from "./market-data";
import { fetchModFlowAnalysisMarketData } from "./modflow-client";
import { aggregateModFlowCandles } from "./news-candles";
import { analyseNewsCheckpoint, type NewsAnalysisEvidence, type NewsCheckpoint } from "./news-analysis";
import { FLAT_MOVE_THRESHOLD_PCT, hasActualPrint, predictionRationale, REACTION_BAR_MS, REACTION_WINDOW_MS, sameNewsMarketSource, scoreNewsReaction } from "./news-rules";

const LOOKBACK_MS = 15 * 86_400_000;
const RETRY_MS = 5 * 60_000;
const CHECKPOINTS: Array<{ name: NewsCheckpoint; minutes: number }> = [
  { name: "3H", minutes: 180 },
  { name: "2H", minutes: 120 },
  { name: "1H", minutes: 60 },
];
const CHECKPOINT_WINDOW_MS = 20 * 60_000;

type NewsAudit = {
  eventKey: string;
  title: string;
  releaseAt: number;
  actual?: string;
  stages: Partial<Record<NewsCheckpoint, NewsAnalysisEvidence>>;
};

function makeEventKey(event: EconomicEvent) {
  return `${event.currency}:${event.dateIso.slice(0, 10)}:${event.title.trim().toLowerCase().replace(/\s+/g, " ")}`;
}

async function readAudit(eventKey: string): Promise<NewsAudit | null> {
  const [row] = await db.select().from(systemState).where(eq(systemState.key, `news_analysis:${eventKey}`)).limit(1);
  return row?.value as unknown as NewsAudit | undefined ?? null;
}

async function writeAudit(audit: NewsAudit) {
  const key = `news_analysis:${audit.eventKey}`;
  await db.insert(systemState).values({ key, value: audit as unknown as Record<string, unknown> })
    .onConflictDoUpdate({ target: systemState.key, set: { value: audit as unknown as Record<string, unknown>, updatedAt: new Date() } });
}

/** Runs once per 3H/2H/1H checkpoint from the 15-minute alert cron. */
export async function processNewsPredictionCheckpoints(feed: EconomicCalendarResult): Promise<number> {
  if (feed.status !== "LIVE") return 0;
  const now = Date.now();
  const candidates = feed.events.filter((event) =>
    event.currency.trim().toUpperCase() === "USD" &&
    (event.impact === "High" || event.impact === "Medium") &&
    event.timestamp > now - CHECKPOINT_WINDOW_MS && event.timestamp - now <= 3 * 60 * 60_000 + CHECKPOINT_WINDOW_MS &&
    (!hasActualPrint(event) || event.timestamp <= now)
  ).slice(0, 5);

  let completed = 0;
  for (const event of candidates) {
    const eventKey = makeEventKey(event);
    const audit = await readAudit(eventKey) ?? {
      eventKey,
      title: event.title,
      releaseAt: event.timestamp,
      stages: {},
    };
    const remainingMs = event.timestamp - now;
    const due = CHECKPOINTS.find((checkpoint) =>
      Math.abs(remainingMs - checkpoint.minutes * 60_000) <= CHECKPOINT_WINDOW_MS &&
      !audit.stages[checkpoint.name]
    ) ?? (remainingMs > 0 && remainingMs < 40 * 60_000 && !audit.stages["1H"] ? CHECKPOINTS[2] : undefined);

    if (due) {
      try {
        const evidence = await analyseNewsCheckpoint(event, due.name);
        audit.stages[due.name] = evidence;
        await writeAudit(audit);
        completed++;
      } catch (error) {
        console.error(`News ${due.name} checkpoint failed for ${event.title}:`, error);
      }
    }

    // Retry final-row persistence on later cron passes if the audit write succeeded first.
    const finalEvidence = audit.stages["1H"];
    if (finalEvidence) {
      try {
        const [existing] = await db.select().from(newsPredictions)
          .where(eq(newsPredictions.eventKey, eventKey)).limit(1);
        const values = {
          title: event.title,
          currency: event.currency,
          impact: event.impact,
          direction: finalEvidence.direction,
          forecast: event.forecast,
          previous: event.previous,
          releaseAt: new Date(event.timestamp),
          publishedAt: new Date(finalEvidence.evaluatedAt),
          outcome: finalEvidence.direction === "NO_CALL" ? "NO_CALL" as const : "PENDING" as const,
          assessedAt: finalEvidence.direction === "NO_CALL" ? new Date(finalEvidence.evaluatedAt) : null,
        };
        if (!existing) {
          await db.insert(newsPredictions).values({ eventKey, ...values }).onConflictDoNothing();
        } else if (existing.publishedAt.getTime() < finalEvidence.evaluatedAt - 5_000) {
          // Replace only pre-stage legacy forecasts. The 1H staged prediction is immutable.
          await db.update(newsPredictions).set(values).where(eq(newsPredictions.eventKey, eventKey));
        }
      } catch (error) {
        console.error(`Final news prediction persistence failed for ${event.title}:`, error);
      }
    }
  }
  return completed;
}

export async function publishScheduledPredictions() {
  return fetchEconomicCalendar();
}

export async function getUpcomingPredictions() {
  const feed = await publishScheduledPredictions();
  const rows = await db.select().from(newsPredictions)
    .where(and(gt(newsPredictions.releaseAt, new Date()), lt(newsPredictions.publishedAt, newsPredictions.releaseAt), inArray(newsPredictions.direction, ["BUY", "SELL"])))
    .orderBy(asc(newsPredictions.releaseAt)).limit(100);
  const audits = rows.length ? await db.select().from(systemState)
    .where(inArray(systemState.key, rows.map((row) => `news_analysis:${row.eventKey}`))) : [];
  const auditByKey = new Map(audits.map((row) => [row.key.replace(/^news_analysis:/, ""), row.value]));
  const predictions = rows.flatMap((row) => {
    const audit = auditByKey.get(row.eventKey) as unknown as NewsAudit | undefined;
    const finalEvidence = audit?.stages?.["1H"];
    if (!finalEvidence || finalEvidence.direction !== row.direction || row.direction === "NO_CALL") return [];
    const stageReasons = finalEvidence.reasons.join(" ");
    return [{ eventKey: row.eventKey, title: row.title, releaseAt: row.releaseAt, direction: row.direction, currency: row.currency, impact: row.impact, forecast: row.forecast, previous: row.previous, analysisAudit: audit, rationale: stageReasons || predictionRationale({ ...row, direction: row.direction as "BUY" | "SELL" }) }];
  });
  return { predictions, source: feed.source, status: feed.status, error: feed.error };
}

export async function settleNewsPredictions(now = Date.now()) {
  const matureAt = new Date(now - REACTION_WINDOW_MS);
  const calendar = await fetchEconomicCalendar().catch(() => null);
  if (calendar?.status === "LIVE") {
    for (const event of calendar.events.filter((item) => item.timestamp <= now && hasActualPrint(item))) {
      const eventKey = makeEventKey(event);
      const audit = await readAudit(eventKey) ?? { eventKey, title: event.title, releaseAt: event.timestamp, stages: {} };
      if (audit.actual !== event.actual) await writeAudit({ ...audit, actual: event.actual });
    }
  }
  await db.update(newsPredictions).set({
    outcome: sql<"MATCHED" | "OPPOSITE">`CASE WHEN (${newsPredictions.direction} = 'BUY' AND ${newsPredictions.movePct} > 0) OR (${newsPredictions.direction} = 'SELL' AND ${newsPredictions.movePct} < 0) THEN 'MATCHED' ELSE 'OPPOSITE' END`,
  }).where(and(eq(newsPredictions.outcome, "FLAT"), inArray(newsPredictions.direction, ["BUY", "SELL"]), sql`abs(${newsPredictions.movePct}) >= ${FLAT_MOVE_THRESHOLD_PCT}`));
  await db.update(newsPredictions).set({ outcome: "UNAVAILABLE", assessedAt: new Date(now) })
    .where(and(eq(newsPredictions.outcome, "PENDING"), lt(newsPredictions.releaseAt, new Date(now - LOOKBACK_MS))));
  const due = await db.select().from(newsPredictions).where(and(
    inArray(newsPredictions.outcome, ["PENDING", "UNAVAILABLE"]), gt(newsPredictions.releaseAt, new Date(now - LOOKBACK_MS)),
    lte(newsPredictions.releaseAt, matureAt), lt(newsPredictions.publishedAt, newsPredictions.releaseAt),
    or(isNull(newsPredictions.assessedAt), lt(newsPredictions.assessedAt, new Date(now - RETRY_MS))),
  )).orderBy(asc(newsPredictions.releaseAt)).limit(120);
  if (!due.length) return;
  // Grade against the exact ModFlow Gold feed used by the 1H prediction, never a separate PAXG proxy.
  const [flowMarket, audits] = await Promise.all([
    fetchModFlowAnalysisMarketData().catch((error) => {
      console.error("ModFlow reaction candles unavailable:", error);
      return null;
    }),
    db.select().from(systemState)
      .where(inArray(systemState.key, due.map((row) => `news_analysis:${row.eventKey}`))),
  ]);
  const auditByKey = new Map(audits.map((row) => [row.key.replace(/^news_analysis:/, ""), row.value as unknown as NewsAudit]));
  const currentSource = flowMarket ? `${flowMarket.source} · ${flowMarket.provider_symbol}` : undefined;
  const m5Candles = flowMarket ? aggregateModFlowCandles(flowMarket.candles, 5) : [];
  const candlesByTime = new Map(m5Candles.map((candle) => [candle.time, candle]));
  const marketFresh = Boolean(flowMarket && flowMarket.data_age_ms >= 0 && flowMarket.data_age_ms <= 180_000);

  await db.transaction(async (tx) => {
    for (const row of due) {
      if (row.direction === "NO_CALL") continue;
      const audit = auditByKey.get(row.eventKey);
      const expectedSource = audit?.stages?.["1H"]?.market?.source;
      const sourceMatches = sameNewsMarketSource(expectedSource, currentSource);
      const result = marketFresh && sourceMatches
        ? scoreNewsReaction(candlesByTime, row.releaseAt.getTime(), row.direction, now)
        : null;
      await tx.update(newsPredictions).set({
        outcome: result?.outcome ?? "UNAVAILABLE",
        movePct: result?.movePct ?? null,
        assessedAt: new Date(now),
      }).where(and(eq(newsPredictions.eventKey, row.eventKey), inArray(newsPredictions.outcome, ["PENDING", "UNAVAILABLE"])));
    }
  });

}

export async function getPredictionHistory() {
  const rows = await db.select().from(newsPredictions)
    .where(and(lte(newsPredictions.releaseAt, new Date()), lt(newsPredictions.publishedAt, newsPredictions.releaseAt)))
    .orderBy(desc(newsPredictions.releaseAt), asc(newsPredictions.title)).limit(150);
  const audits = rows.length ? await db.select().from(systemState)
    .where(inArray(systemState.key, rows.map((row) => `news_analysis:${row.eventKey}`))) : [];
  const auditByKey = new Map(audits.map((row) => [row.key.replace(/^news_analysis:/, ""), row.value]));
  return rows.map((row) => {
    const audit = auditByKey.get(row.eventKey) as unknown as NewsAudit | undefined;
    const stageReasons = audit?.stages?.["1H"]?.reasons?.join(" ");
    return {
      ...row,
      analysisAudit: audit ?? null,
      rationale: stageReasons || (row.direction === "NO_CALL"
        ? "Freyr did not issue a directional gold call because the staged macro, market-structure and independent ModFlow checks did not meet the required evidence threshold."
        : predictionRationale({ ...row, direction: row.direction as "BUY" | "SELL" })),
    };
  });
}
