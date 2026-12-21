"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, RefreshCw, Share2 } from "lucide-react";
import { type EconomicEvent } from "@/lib/market-data";
import { Chip, DataStatusBadge, EmptyState, ErrorBanner, PageHero, PanelSkeleton, SectionLabel, SegmentedControl, cn, formatClock, formatDateTime, formatDayHeading, formatPct } from "@/components/ui/primitives";

type Tab = "predictions" | "calendar" | "history";
type CheckpointSnapshot = { direction: "BUY" | "SELL" | "NO_CALL"; score: number; macro?: { trend?: { direction: "BUY" | "SELL" | null; source: string; explanation: string } }; modflow: { confirmed: boolean; explanation: string }; fed: { source: string; explanation: string }; market: { source: string; h1: string; m15: string; m5: string; liquidity: string; orderBlocks: string; fairValueGaps: string; positioning: string; volatility: string } };
type NewsAudit = { actual?: string; stages?: Partial<Record<"3H" | "2H" | "1H", CheckpointSnapshot>> };
type Prediction = { eventKey: string; title: string; releaseAt: string; direction: "BUY" | "SELL"; currency: string; impact: string; forecast: string; previous: string; rationale: string; analysisAudit?: NewsAudit | null };
type HistoryItem = Omit<Prediction, "currency" | "impact" | "direction"> & { direction: "BUY" | "SELL" | "NO_CALL"; currency: string; impact: string; forecast: string; previous: string; rationale: string; publishedAt: string; outcome: "PENDING" | "MATCHED" | "OPPOSITE" | "FLAT" | "NO_CALL" | "UNAVAILABLE"; movePct: number | null };
type CalendarData = { events: EconomicEvent[]; status: string; error?: string; fetchedAt: string };
type NewsData = { predictions?: Prediction[]; history?: HistoryItem[]; events?: EconomicEvent[]; status?: string; error?: string; fetchedAt?: string };

const SECTIONS: Array<{ value: Tab; label: string }> = [{ value: "predictions", label: "Predictions" }, { value: "calendar", label: "Calendar" }, { value: "history", label: "History" }];
const OUTCOMES = {
  MATCHED: { label: "HIT", tone: "bull" }, OPPOSITE: { label: "MISS", tone: "bear" },
  NO_CALL: { label: "NO CALL", tone: "neutral" }, FLAT: { label: "FLAT", tone: "neutral" }, PENDING: { label: "Awaiting result", tone: "neutral" },
  UNAVAILABLE: { label: "Data unavailable", tone: "neutral" },
} as const;

function groupByDay<T>(items: T[], time: (item: T) => string | number, timezone: string) {
  const days = new Map<string, T[]>();
  for (const item of items) {
    const label = formatDayHeading(time(item), timezone);
    const list = days.get(label) ?? [];
    list.push(item);
    days.set(label, list);
  }
  return [...days];
}

function ReleaseCard({ title, timestamp, timezone, badge, detailLine, children, past = false, shareAction }: { title: string; timestamp: string | number; timezone: string; badge: React.ReactNode; detailLine?: React.ReactNode; children?: React.ReactNode; past?: boolean; shareAction?: React.ReactNode }) {
  const content = (
    <div className={`news-card-grid${past ? " news-past" : ""}`} data-past={past ? "true" : undefined}>
      <time className="news-time" dateTime={new Date(timestamp).toISOString()}>{formatClock(timestamp, timezone)}</time>
      <div className="min-w-0">
        <div className="news-card-title">{title}</div>
        {detailLine && <div className="news-card-meta">{detailLine}</div>}
      </div>
      <div className="news-card-badge"><span className="flex items-center gap-2">{badge}{shareAction}</span>{children && <ChevronDown aria-hidden="true" className="news-disclosure" size={15} />}</div>
    </div>
  );
  const tone = past ? "news-card news-card-past" : "news-card";
  if (!children) return <article className={tone}>{content}</article>;
  return <details className={tone}><summary>{content}</summary><div className="news-card-details">{children}</div></details>;
}

function Figures({ forecast, previous, actual }: { forecast: string; previous: string; actual?: string }) {
  return <dl className={cn("grid gap-2", actual === undefined ? "grid-cols-2" : "grid-cols-3")}>
    {[...(actual === undefined ? [] : [["Actual", actual]]), ["Forecast", forecast], ["Previous", previous]].map(([name, value]) => (
      <div key={name} className="min-w-0"><dt className="text-[11px] text-ink-secondary">{name}</dt><dd className="mt-0.5 break-words font-medium tabular-nums text-ink">{value || "—"}</dd></div>
    ))}
  </dl>;
}

function CheckpointEvidence({ audit }: { audit?: NewsAudit | null }) {
  const checkpoints = (["3H", "2H", "1H"] as const).flatMap((stage) => audit?.stages?.[stage] ? [[stage, audit.stages[stage]] as const] : []);
  if (!checkpoints.length && !audit?.actual) return null;
  return <div className="mt-4 rounded-xl border border-ink/[0.08] p-3">
    {audit?.actual && <p className="mb-3 text-[12px] text-ink">Actual release: <strong className="font-semibold tabular-nums">{audit.actual}</strong></p>}
    {checkpoints.length > 0 && <><p className="mb-2 text-[10px] font-semibold tracking-[0.16em] text-ink-secondary">PRE-RELEASE CHECKPOINTS · CONFLUENCE SCORE, NOT WIN PROBABILITY</p><div className="grid grid-cols-3 gap-2">{checkpoints.map(([stage, evidence]) => <div key={stage} className="rounded-lg bg-ink/[0.035] p-2"><p className="text-[10px] text-ink-tertiary">{stage}</p><p className="mt-1 text-[12px] font-semibold text-ink">{evidence.direction === "NO_CALL" ? "NO CALL" : evidence.direction}</p><p className="mt-0.5 text-[11px] tabular-nums text-ink-secondary">{evidence.score}/100</p><p className="mt-1 text-[10px] text-ink-tertiary">{evidence.modflow.confirmed ? "ModFlow confirmed" : "ModFlow blocked"}</p><p className="mt-2 text-[10px] leading-relaxed text-ink-secondary">H1 {evidence.market.h1} · M15 {evidence.market.m15} · M5 {evidence.market.m5}</p><p className="mt-1 text-[10px] leading-relaxed text-ink-tertiary">Gold feed: {evidence.market.source}</p><p className="mt-1 text-[10px] leading-relaxed text-ink-tertiary">Liquidity: {evidence.market.liquidity} · OB: {evidence.market.orderBlocks} · FVG: {evidence.market.fairValueGaps}</p><p className="mt-1 text-[10px] leading-relaxed text-ink-tertiary">Volatility: {evidence.market.volatility}</p><p className="mt-1 text-[10px] leading-relaxed text-ink-tertiary">Positioning: {evidence.market.positioning}</p><p className="mt-1 text-[10px] leading-relaxed text-ink-tertiary">Recent macro trend: {evidence.macro?.trend?.explanation ?? "No trend snapshot recorded."}</p><p className="mt-1 text-[10px] leading-relaxed text-ink-tertiary">Trend source: {evidence.macro?.trend?.source ?? "—"}</p><p className="mt-1 text-[10px] leading-relaxed text-ink-tertiary">Fed context: {evidence.fed.source}</p></div>)}</div></>}
    {checkpoints.length > 0 && <p className="mt-3 text-[10px] leading-relaxed text-ink-tertiary">L2 positioning and M5 volatility are recorded in the checkpoint audit. The L2 snapshot is venue-specific and is not global open interest or COT data.</p>}
  </div>;
}

function modelLabel(title: string) {
  const value = title.toLowerCase();
  if (value.includes("cpi")) return "CPI LEAN MODEL";
  if (/trade balance|trade deficit|deficit/.test(value)) return "TRADE BALANCE MODEL";
  if (/inventor/.test(value)) return "INVENTORY REVIEW";
  if (/import prices|export prices/.test(value)) return "TRADE PRICE REVIEW";
  if (value.includes("ppi")) return "PPI LEAN MODEL";
  if (/payroll|employment|unemployment|jobless|claims|wages/.test(value)) return "EMPLOYMENT LEAN MODEL";
  if (/gdp|retail sales|industrial production/.test(value)) return "GROWTH LEAN MODEL";
  return "USD DATA LEAN MODEL";
}

function PredictionModelCard({ item, timezone, onShare }: { item: Prediction; timezone: string; onShare: () => void }) {
  const usdHot = item.direction === "SELL";
  return <details className="freyr-panel group overflow-hidden rounded-[24px]">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 marker:hidden sm:p-5 [&::-webkit-details-marker]:hidden">
      <div className="min-w-0 space-y-1.5">
        <span className="block text-[10px] font-semibold tracking-[0.18em] text-accent">{modelLabel(item.title)}</span>
        <span className="block truncate text-[13px] font-semibold text-ink">{item.title}</span>
        <span className="block text-[10px] text-ink-tertiary">{formatDateTime(item.releaseAt, timezone, { short: true })}</span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span className={cn("rounded-full border px-2.5 py-1.5 text-[11px] font-semibold", item.direction === "SELL" ? "border-bear/30 bg-bear/10 text-bear" : "border-bull/30 bg-bull/10 text-bull")}>{item.direction === "SELL" ? "↘ Gold SELL" : "↗ Gold BUY"}</span>
        <button type="button" title="Share prediction" aria-label="Share prediction" className="freyr-icon-button" onClick={(event) => { event.preventDefault(); event.stopPropagation(); onShare(); }}><Share2 size={15} aria-hidden="true" /></button>
        <ChevronDown aria-hidden="true" size={16} className="text-ink-secondary transition-transform group-open:rotate-180" />
      </div>
    </summary>
    <div className="border-t border-ink/[0.08] px-4 pb-4 pt-3 sm:px-5 sm:pb-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[10px] font-semibold tracking-[0.16em] text-ink-secondary">PREDICTION EXPLANATION</span>
        <span className="rounded-full border border-outline px-2.5 py-1 text-[10px] text-ink-secondary">80/100 confluence gate</span>
      </div>
      <p className="mt-3 text-[13px] leading-relaxed text-ink">{item.rationale}</p>
      <CheckpointEvidence audit={item.analysisAudit} />
      <div className="my-4 border-t border-ink/[0.08]" />
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold tracking-[0.16em] text-ink-secondary">LEADING INPUT</span>
        <span className="text-[10px] text-ink-tertiary">{item.currency} · {item.impact} impact</span>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-ink">{item.title}</p>
          <p className="mt-1 text-[11px] text-ink-secondary">Forecast <span className="font-mono tabular-nums text-ink">{item.forecast || "—"}</span><span className="mx-2 text-ink-tertiary">/</span>Previous <span className="font-mono tabular-nums text-ink">{item.previous || "—"}</span></p>
        </div>
        <span title={usdHot ? "The model treats this comparison as supportive of a firmer US dollar." : "The model treats this comparison as supportive of a softer US dollar."} className={cn("shrink-0 rounded-full border px-3 py-1 text-[11px] font-semibold", usdHot ? "border-bear/30 bg-bear/10 text-bear" : "border-bull/30 bg-bull/10 text-bull")}>{usdHot ? "Hot" : "Cool"}</span>
      </div>
      <div className="my-4 border-t border-ink/[0.08]" />
      <p className="text-[11.5px] leading-relaxed text-ink-secondary">Pre-release decision combines calendar consensus versus the previous reading, a 2-year Treasury yield proxy, H1/M15/M5 structure and independent ModFlow confirmation. The 80/100 score is a rule-based evidence score, not a calibrated probability of success.</p>
    </div>
  </details>;
}

export function CalendarView({ timezone, navigation }: { timezone: string; navigation?: ReactNode }) {
  const [tab, setTab] = useState<Tab>("predictions");
  useEffect(() => {
    const fromHash = () => {
      const hash = window.location.hash.replace("#", "");
      if (hash === "calendar" || hash === "predictions" || hash === "history" || hash === "news") setTab(hash === "news" ? "predictions" : hash);
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);
  const [data, setData] = useState<Partial<Record<Tab, NewsData>>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState("");
  const refresh = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    const fetchSection = async (showLoading = true) => {
      if (showLoading) { setLoading(true); setError(undefined); }
      try {
        const url = tab === "calendar" ? "/api/calendar" : `/api/news?view=${tab}`;
        const response = await fetch(url, { cache: "no-store", signal: controller.signal });
        const payload: NewsData = await response.json();
        if (!response.ok) throw new Error(payload.error ?? "This section is temporarily unavailable.");
        if (!controller.signal.aborted) {
          setData((previous) => ({ ...previous, [tab]: payload }));
          setError(payload.error);
        }
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Couldn’t load News.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void fetchSection();
    const timer = window.setInterval(() => { if (!document.hidden) void fetchSection(false); }, 60_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [tab, revision]);

  const predictions = useMemo(() => groupByDay(data.predictions?.predictions ?? [], (item) => item.releaseAt, timezone), [data.predictions, timezone]);
  const historyItems = data.history?.history ?? [];
  const history = useMemo(() => groupByDay(historyItems, (item) => item.releaseAt, timezone), [historyItems, timezone]);
  const historyWins = historyItems.filter((item) => item.outcome === "MATCHED").length;
  const historyMisses = historyItems.filter((item) => item.outcome === "OPPOSITE").length;
  const historyFlats = historyItems.filter((item) => item.outcome === "FLAT").length;
  const historyResolved = historyWins + historyMisses;
  const historyNoCalls = historyItems.filter((item) => item.outcome === "NO_CALL").length;
  const historyHitRate = historyResolved ? Math.round((historyWins / historyResolved) * 100) : null;
  const calendar: CalendarData | undefined = data.calendar?.events ? { events: data.calendar.events, status: data.calendar.status ?? "UNAVAILABLE", fetchedAt: data.calendar.fetchedAt ?? "", error: data.calendar.error } : undefined;
  const scheduleEvents = useMemo(() => (calendar?.events ?? []).filter((event) => (event.impact === "High" || event.impact === "Medium") && event.currency.trim().toUpperCase() === "USD"), [calendar]);
  const schedule = groupByDay(scheduleEvents, (item) => item.timestamp, timezone);
  const uninitialized = loading && !data[tab];

  async function sharePrediction(item: Prediction | HistoryItem, outcome?: string) {
    const direction = item.direction === "NO_CALL" ? "NO CALL" : `Gold ${item.direction}`;
    const lines = [
      "Freyr · Gold News Prediction",
      item.title,
      `${direction} · ${formatDateTime(item.releaseAt, timezone, { short: true })}`,
      `Forecast: ${item.forecast || "—"} · Previous: ${item.previous || "—"}`,
      outcome ? `Result: ${outcome}` : "",
      "Prediction rationale:",
      item.rationale,
      "Shared from Freyr."
    ].filter(Boolean);
    const text = lines.join("\\n");
    setNotice("");
    try {
      if (navigator.share) await navigator.share({ title: `Freyr · ${item.title}`, text, url: new URL("/#calendar", window.location.origin).href });
      else { await navigator.clipboard.writeText(text); setNotice("Prediction copied."); }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) setNotice("Sharing wasn’t available on this device.");
    }
  }

  return (
    <div className="freyr-primary-view">
      <PageHero title="News" description="Gold calls and market-moving releases." actions={navigation} />
      <SegmentedControl options={SECTIONS} value={tab} onChange={(value) => { setTab(value); setNotice(""); }} ariaLabel="News sections" />
      <div className="freyr-section-caption">
        <SectionLabel>{tab === "predictions" ? "XAU/USD · Gold calls" : tab === "calendar" ? "Gold · USD medium & high-impact releases" : "XAU/USD · Prediction history"}</SectionLabel>
        <div className="flex shrink-0 items-center gap-0.5">
          
          {tab === "calendar" && calendar && <DataStatusBadge status={calendar.status} />}
          <button type="button" className="freyr-icon-button" onClick={refresh} title="Refresh news" aria-label="Refresh news" disabled={loading}><RefreshCw size={18} aria-hidden="true" /></button>
        </div>
      </div>
      {notice && <p role="status" className="text-[12px] text-ink-secondary">{notice}</p>}
      {error && tab !== "calendar" && <ErrorBanner message={error} onRetry={refresh} />}
      {tab === "calendar" && calendar?.error && (calendar.events.length > 0 || calendar.status === "UNAVAILABLE") && (
        <div className="freyr-notice" role="status">
          <span>{calendar.error}</span>
          <button type="button" onClick={refresh}>Retry</button>
        </div>
      )}
      {uninitialized ? <PanelSkeleton rows={5} /> : tab === "predictions" ? (
        <section aria-label="Upcoming gold predictions" className="space-y-5 sm:space-y-6">
          {predictions.length === 0 ? <EmptyState title="No upcoming predictions" description="New gold calls appear here when upcoming USD releases meet the prediction rules." /> : predictions.map(([day, list]) => (
            <section key={day} className="space-y-2.5">
              <SectionLabel>{day}</SectionLabel>
              {list.map((item) => <PredictionModelCard key={item.eventKey} item={item} timezone={timezone} onShare={() => void sharePrediction(item)} />)}
            </section>
          ))}
        </section>
      ) : tab === "calendar" ? (
        <section aria-label="Forex Factory calendar" className="space-y-5 sm:space-y-6">
          {schedule.length === 0 ? (calendar && calendar.status === "UNAVAILABLE" ? (
            <div className="freyr-notice" role="status">
              <span>Calendar feed is temporarily unavailable.</span>
              <button type="button" onClick={refresh}>Retry</button>
            </div>
          ) : <EmptyState title="No releases scheduled" description="No medium- or high-impact USD releases scheduled in this week’s feed." />) : schedule.map(([day, list]) => (
            <section key={day} className="space-y-2.5">
              <SectionLabel>{day}</SectionLabel>
              {list.map((event) => {
                const past = event.timestamp < Date.now();
                return <ReleaseCard key={event.id} title={event.title} timestamp={event.timestamp} timezone={timezone} past={past}
                  badge={<>{past && <span className="released-tag">Released</span>}<Chip tone={event.impact === "High" ? "bear" : "neutral"}>{event.impact === "Holiday" ? "Bank holiday" : event.impact}</Chip></>}
                  detailLine={<>{event.currency}<span aria-hidden="true">·</span>{event.category}</>}>
                  <Figures forecast={event.forecast} previous={event.previous} actual={event.actual === "Pending" ? "Not reported" : event.actual} />
                </ReleaseCard>;
              })}
            </section>
          ))}
          <p className="news-note">Times shown in {timezone.replaceAll("_", " ")}. Released events are dimmed; actual figures appear when reported.</p>
        </section>
      ) : (
        <section aria-label="Prediction history" className="space-y-5 sm:space-y-6">
          {historyItems.length > 0 && <div className="grid grid-cols-2 gap-2 sm:grid-cols-4"><div className="freyr-panel rounded-2xl p-3"><p className="text-[10px] text-ink-secondary">RECENT HIT RATE</p><p className="mt-1 text-xl font-semibold tabular-nums text-ink">{historyHitRate === null ? "—" : `${historyHitRate}%`}</p></div><div className="freyr-panel rounded-2xl p-3"><p className="text-[10px] text-ink-secondary">RECENT RESOLVED</p><p className="mt-1 text-xl font-semibold tabular-nums text-ink">{historyResolved}</p></div><div className="freyr-panel rounded-2xl p-3"><p className="text-[10px] text-ink-secondary">NO CALLS</p><p className="mt-1 text-xl font-semibold tabular-nums text-ink">{historyNoCalls}</p></div><div className="freyr-panel rounded-2xl p-3"><p className="text-[10px] text-ink-secondary">FLAT</p><p className="mt-1 text-xl font-semibold tabular-nums text-ink">{historyFlats}</p></div></div>}
          {history.length === 0 ? <EmptyState title="No prediction outcomes yet" description="Only predictions published before their release enter this history. Older events are not backfilled." /> : history.map(([day, list]) => (
            <section key={day} className="space-y-2.5">
              <SectionLabel>{day}</SectionLabel>
              {list.map((item) => {
                const outcome = OUTCOMES[item.outcome];
                return <ReleaseCard key={item.eventKey} title={item.title} timestamp={item.releaseAt} timezone={timezone}
                  badge={<Chip tone={outcome.tone}>{outcome.label}</Chip>}
                  shareAction={item.outcome === "MATCHED" ? <button type="button" title="Share winning prediction" aria-label="Share winning prediction" className="freyr-icon-button" onClick={(event) => { event.preventDefault(); event.stopPropagation(); void sharePrediction(item, "HIT"); }}><Share2 size={15} aria-hidden="true" /></button> : undefined}
                  detailLine={<>{item.direction === "NO_CALL" ? "No directional call" : `Gold ${item.direction.toLowerCase()}`}{item.movePct !== null && <><span aria-hidden="true"> · </span><span className="tabular-nums">{formatPct(item.movePct)} move</span></>}</>}>
                  <Figures forecast={item.forecast} previous={item.previous} actual={item.analysisAudit?.actual} />
                  <p className="mt-3 text-[12px] leading-relaxed text-ink-secondary">{item.rationale}</p>
                  <CheckpointEvidence audit={item.analysisAudit} />
                  <p className="mt-3 text-ink-secondary">Published {formatDateTime(item.publishedAt, timezone, { short: true })}. {item.direction === "NO_CALL" ? "Freyr did not issue a directional gold prediction for this release." : item.outcome === "PENDING" ? "The two-hour reaction window hasn’t closed yet." : item.outcome === "UNAVAILABLE" ? "Gold candles for this window aren’t available yet." : "Compared completed gold candles before the release and two hours after."}</p>
                </ReleaseCard>;
              })}
            </section>
          ))}
          {history.length > 0 && <p className="news-note">HIT means gold moved in the published direction. MISS means it moved in the opposite direction. FLAT means the two-hour move stayed below 0.02%. NO CALL means no directional prediction was published.</p>}
        </section>
      )}
    </div>
  );
}
