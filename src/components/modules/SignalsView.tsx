"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { Button, cleanCopy, DirectionBadge, ErrorBanner, ModalSheet, PageHero, SectionLabel, SignalStatusBadge, cn, formatCurrency, formatDataStatus, formatDateTime, formatPrice, formatTimeAgo } from "@/components/ui/primitives";
import { isOpenSignal, isTargetHit, statusLabel, type SignalStatus } from "@/lib/signal-policy";
import { getInstrument } from "@/lib/market-data";
import { MarketWatch, type MarketPulse } from "./MarketWatch";

interface AuditEvent { id: number; eventType: string; newStatus: string; observedPrice: number | null; note: string; createdAt: string }
interface Signal {
  id: number; symbol: string; direction: "BUY" | "SELL"; entryPrice: number; stopLoss: number; takeProfit: number;
  riskReward: number; confidence: number; timeframe: string; strategyName: string; marketConditions: string; confirmations: string[];
  invalidationRule: string; status: SignalStatus; dataStatus: string; publishedAt: string; closedAt: string | null;
  currentPrice: number | null; quoteObservedAt?: string | null; example: boolean; managedBy?: "MODFLOW" | "LEGACY_FREYR" | "EXAMPLE"; events: AuditEvent[];
}
interface SignalData {
  signals: Signal[];
  marketStatus?: { symbol: string; isClosed: boolean; timezone: string; reason: string; nextOpen: string };
}

const MARKET_META: Record<string, [string, string, number]> = {
  XAUUSD: ["XAU/USD", "Gold / US dollar", 2], XAUFUT: ["XAU futures", "COMEX gold", 2], BTCUSD: ["BTC/USD", "Bitcoin / US dollar", 1],
  ETHUSD: ["ETH/USD", "Ether / US dollar", 2], SOLUSD: ["SOL/USD", "Solana / US dollar", 2], XRPUSD: ["XRP/USD", "XRP / US dollar", 4],
  EURUSD: ["EUR/USD", "Euro / US dollar", 5], GBPUSD: ["GBP/USD", "Pound / US dollar", 5], USDJPY: ["USD/JPY", "US dollar / yen", 3],
  US500: ["US500", "S&P 500", 2], NAS100: ["NAS100", "Nasdaq 100", 2], US30: ["US30", "Dow Jones", 2], DXY: ["DXY", "US dollar index", 3],
};
const marketName = (symbol: string) => MARKET_META[symbol] ?? ([symbol, "", 2] as const);
const compactPips = (value: number) => `${value > 0 ? "+" : ""}${new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(value)}`;
function SummaryStat({ label, value, tone = "neutral" }: { label: string; value: ReactNode; tone?: "neutral" | "bull" | "bear" | "accent" }) {
  const color = tone === "bull" ? "text-bull" : tone === "bear" ? "text-bear" : "text-ink";
  return <div className="min-w-0 space-y-1.5">
    <p className="truncate text-center text-[9px] font-semibold uppercase leading-tight tracking-[0.075em] text-ink-secondary sm:text-[10px]">{label}</p>
    <div className="freyr-card flex min-h-[73px] min-w-0 flex-col items-center justify-center px-1.5 py-2.5 text-center sm:min-h-[91px]">
      <div className={cn("text-[clamp(12px,3.8vw,18px)] font-semibold leading-tight tracking-[-0.04em] tabular-nums", color)}>{value}</div>
    </div>
  </div>;
}

function PriceLevels({ signal }: { signal: Signal }) {
  const precision = signal.symbol === "XAUUSD" ? 0 : marketName(signal.symbol)[2];
  return <dl className="grid grid-cols-3 gap-2.5">
    {[{ name: "Entry", price: signal.entryPrice, tone: "text-ink" }, { name: "Stop loss", price: signal.stopLoss, tone: "text-bear" }, { name: "Take profit", price: signal.takeProfit, tone: "text-bull" }].map((level) => (
      <div key={level.name} className="freyr-inset flex min-h-[55px] min-w-0 flex-col justify-center px-1 py-2.5 text-center sm:min-h-[65px] sm:px-2">
        <dt className="freyr-eyebrow text-[9px] sm:text-[10px]">{level.name}</dt>
        <dd className={cn("mt-1 break-words text-[clamp(14px,4vw,21px)] font-semibold leading-tight tracking-tight tabular-nums", level.price === undefined ? "text-ink-tertiary" : level.tone)}>{formatPrice(level.price, precision)}</dd>
      </div>
    ))}
  </dl>;
}

function CurrentSignal({ signal, onOpen, timezone }: { signal: Signal; onOpen: () => void; timezone: string }) {
  const [name, subtitle] = marketName(signal.symbol);
  const active = isOpenSignal(signal.status);
  const orderText = [signal.marketConditions, ...signal.confirmations].join(" ");
  const stateLabel = signal.status === "PENDING" && /limit[\s_-]?order/i.test(orderText)
    ? "Limit Order"
    : signal.status === "PENDING" ? "Pending" : active ? "Active" : statusLabel[signal.status] ?? signal.status;
  return <article className="freyr-panel space-y-3.5 p-3.5 sm:space-y-4 sm:p-5">
    <div className="flex items-start justify-between gap-2.5">
      <div>
        <h2 className="text-[19px] font-bold leading-tight tracking-tight text-ink sm:text-[22px]">{name}</h2>
        <p className="mt-0.5 text-[13px] text-ink-secondary">{subtitle}</p>
        {signal.managedBy === "LEGACY_FREYR" && <p className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-amber-400">Legacy Freyr · not monitored by ModFlow</p>}
      </div>
      <DirectionBadge direction={signal.direction} />
    </div>
    <PriceLevels signal={signal} />
    <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-ink-secondary">
      <span>Risk : reward <strong className="ml-1 font-medium tabular-nums text-ink">1:{Number(signal.riskReward).toFixed(2)}</strong></span>
      <span className="inline-flex items-center rounded-full border border-ink/[0.12] bg-elevated px-2.5 py-1 text-[11px] font-semibold text-ink">{stateLabel}</span>
    </div>
    <div className="freyr-inset px-3 py-2.5 text-[12.5px] leading-relaxed text-ink-secondary sm:px-3.5 sm:py-3">
      <p><strong className="font-semibold text-ink">Posted {formatTimeAgo(signal.publishedAt).toLowerCase()}.</strong></p>
      <div className="mt-0.5 flex min-h-8 flex-wrap items-center justify-between gap-1.5 text-[11px]">
        <time dateTime={signal.publishedAt}>{formatDateTime(signal.publishedAt, timezone, { short: true })}</time>
        <button type="button" className="inline-flex min-h-8 items-center gap-1 rounded-md pl-2 font-semibold text-ink-secondary hover:underline" onClick={onOpen}>Details <ArrowUpRight size={12} aria-hidden="true" /></button>
      </div>
    </div>
  </article>;
}

export function SignalsView({ timezone, monitorTick, gold, onMarkets }: { timezone: string; monitorTick: number; gold: MarketPulse; onMarkets: (symbol: string) => void; navigation?: ReactNode }) {
  const [data, setData] = useState<SignalData>();
  const [loadError, setLoadError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [revision, setRevision] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const completedSignals = useMemo(() => (data?.signals ?? []).filter((signal) =>
    !signal.example &&
    signal.managedBy === "MODFLOW" &&
    ["TP_HIT", "TP2_REACHED", "SL_HIT"].includes(signal.status) &&
    Boolean(signal.closedAt)
  ), [data]);
  const monthlyPerformance = useMemo(() => {
    if (!data) return undefined;
    const monthKey = (value: string | number | Date) => {
      const parts = new Intl.DateTimeFormat("en-CA", {
        year: "numeric", month: "2-digit", timeZone: timezone,
      }).formatToParts(new Date(value));
      return parts.find((part) => part.type === "year")?.value + "-" +
        parts.find((part) => part.type === "month")?.value;
    };
    const currentMonth = monthKey(now);
    const monthTrades = completedSignals.filter((signal) =>
      monthKey(signal.closedAt!) === currentMonth
    );
    const wins = monthTrades.filter((signal) => ["TP_HIT", "TP2_REACHED"].includes(signal.status)).length;
    const netPips = monthTrades.reduce((total, signal) => {
      // The API returns audit events newest-first. Use the latest confirmed exit,
      // not the oldest event after reversing the array.
      const exitEvent = signal.events.find((event) =>
        event.eventType === "MODFLOW_TP_HIT" || event.eventType === "MODFLOW_SL_HIT"
      );
      const fallbackExit = signal.status === "SL_HIT" ? signal.stopLoss : signal.takeProfit;
      const exitPrice = exitEvent?.observedPrice && exitEvent.observedPrice > 0
        ? exitEvent.observedPrice
        : fallbackExit;
      const pipSize = getInstrument(signal.symbol).pipSize;
      const move = signal.direction === "SELL"
        ? signal.entryPrice - exitPrice
        : exitPrice - signal.entryPrice;
      return total + move / pipSize;
    }, 0);
    return {
      winRate: monthTrades.length ? Math.round((wins / monthTrades.length) * 1000) / 10 : null,
      netPips,
      tradesToDate: completedSignals.length,
    };
  }, [data, completedSignals, now, timezone]);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch("/api/signals", { cache: "no-store", signal });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Unable to load signals.");
      if (!signal?.aborted) { setData(payload); setLoadError(""); }
    } catch (err) {
      if (!signal?.aborted) setLoadError(err instanceof Error ? err.message : "Unable to load signals.");
    }
  }, []);

  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load, monitorTick]);
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);

  const open = data?.signals.find((item) => isOpenSignal(item.status));
  const selected = data?.signals.find((item) => item.id === selectedId) ?? null;
  const row = open;

  async function refresh() {
    setRefreshing(true);
    setRevision((value) => value + 1);
    try { await load(); } finally { setRefreshing(false); }
  }

  return <div className="freyr-primary-view">
    <PageHero title="Freyr" actions={<button type="button" className="freyr-icon-button" aria-label="Refresh signals" title="Refresh signals and market cards" onClick={() => void refresh()} disabled={refreshing}><RefreshCw size={18} aria-hidden="true" /></button>} />
    <section className="space-y-2.5" aria-label="Trading performance">
      <div className="grid grid-cols-3 gap-2">
        <SummaryStat label={new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: timezone }).format(new Date(now))} value={monthlyPerformance === undefined ? <span aria-label="Loading monthly win rate" className="block h-6 w-14 animate-pulse rounded-md bg-ink/[0.08]" /> : monthlyPerformance.winRate === null ? "0%" : `${monthlyPerformance.winRate}%`} tone="accent" />
        <SummaryStat label="Monthly P&L" value={monthlyPerformance ? compactPips(monthlyPerformance.netPips) : <span aria-label="Loading performance" className="block h-6 w-14 animate-pulse rounded-md bg-ink/[0.08]" />} tone={monthlyPerformance?.netPips ? monthlyPerformance.netPips > 0 ? "bull" : "bear" : "neutral"} />
        <SummaryStat label="Trades to date" value={monthlyPerformance?.tradesToDate ?? <span aria-label="Loading trade count" className="block h-6 w-14 animate-pulse rounded-md bg-ink/[0.08]" />} />
      </div>
    </section>
    {loadError && <ErrorBanner message={loadError} onRetry={() => void refresh()} />}
    {row && <CurrentSignal signal={row} timezone={timezone} onOpen={() => setSelectedId(row.id)} />}
    {completedSignals.length > 0 && <section className="space-y-2.5" aria-label="Closed signals">
      <div className="flex items-center justify-between"><SectionLabel>Closed signals</SectionLabel><span className="text-[10px] tabular-nums text-ink-tertiary">{completedSignals.length}</span></div>
      <div className="space-y-2">
        {completedSignals.map((signal) => {
          const outcome = signal.status === "SL_HIT" ? "Stop loss hit" : "Take profit hit";
          const exitEvent = signal.events.find((event) => event.eventType === "MODFLOW_TP_HIT" || event.eventType === "MODFLOW_SL_HIT");
          const exitPrice = exitEvent?.observedPrice && exitEvent.observedPrice > 0 ? exitEvent.observedPrice : signal.status === "SL_HIT" ? signal.stopLoss : signal.takeProfit;
          const pips = (signal.direction === "SELL" ? signal.entryPrice - exitPrice : exitPrice - signal.entryPrice) / getInstrument(signal.symbol).pipSize;
          return <button key={signal.id} type="button" onClick={() => setSelectedId(signal.id)} className="freyr-panel flex w-full items-center justify-between gap-3 p-3 text-left transition hover:border-ink/25">
            <span className="min-w-0"><span className="flex items-center gap-2"><strong className="text-[13px] text-ink">{marketName(signal.symbol)[0]}</strong><DirectionBadge direction={signal.direction} /></span><span className="mt-1 block text-[11px] text-ink-secondary">{outcome} · {formatDateTime(signal.closedAt!, timezone, { short: true })}</span></span>
            <span className={cn("shrink-0 text-[12px] font-semibold tabular-nums", pips >= 0 ? "text-bull" : "text-bear")}>{compactPips(pips)} pips <ArrowUpRight className="ml-1 inline" size={12} /></span>
          </button>;
        })}
      </div>
    </section>}
    {!row && !loadError && <section className="freyr-signal-empty" aria-label="Signal availability">
      {!data ? <div role="status" aria-label="Loading signals" className="w-full space-y-3"><div className="h-4 w-36 animate-pulse rounded bg-ink/[0.08]" /><div className="grid grid-cols-3 gap-2"><div className="h-14 animate-pulse rounded-xl bg-ink/[0.06]" /><div className="h-14 animate-pulse rounded-xl bg-ink/[0.06]" /><div className="h-14 animate-pulse rounded-xl bg-ink/[0.06]" /></div><div className="h-9 w-40 animate-pulse rounded-xl bg-ink/[0.07]" /></div> : <>
        <p><strong className="font-semibold text-ink">No active signal.</strong> ModFlow continues scanning for qualified setups.</p>

      </>}
    </section>}
    <MarketWatch gold={gold} revision={revision} onOpen={onMarkets} />

    <ModalSheet open={Boolean(selected)} onClose={() => setSelectedId(null)} title={selected ? marketName(selected.symbol)[0] : "Signal details"} subtitle={selected ? marketName(selected.symbol)[1] : undefined}>
      {selected && <div className="space-y-4">
        <div className="flex items-center justify-between gap-2"><SignalStatusBadge status={selected.status} /><DirectionBadge direction={selected.direction} /></div>
        <PriceLevels signal={selected} />
        <dl className="divide-y divide-ink/[0.07] text-[12.5px]">
          {[ ["Published", formatDateTime(selected.publishedAt, timezone)], ["Closed", selected.closedAt ? formatDateTime(selected.closedAt, timezone) : "—"], ["Outcome", statusLabel[selected.status] ?? selected.status], ["Engine", "ModFlow"] ].map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3 py-2"><dt className="text-ink-secondary">{label}</dt><dd className="text-right tabular-nums text-ink">{value}</dd></div>
          ))}
        </dl>
        <p className="text-[12px] leading-relaxed text-ink-secondary">{cleanCopy(selected.marketConditions)}</p>
        {selected.invalidationRule && <p className="text-[12px] text-ink-secondary"><strong className="text-ink">Invalidation:</strong> {selected.invalidationRule}</p>}
        {selected.confirmations.length > 0 && <details className="freyr-inset p-3 text-[12px] text-ink-secondary"><summary className="cursor-pointer font-medium text-ink">Confirmations</summary><ul className="mt-2 list-disc space-y-1 pl-4">{selected.confirmations.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul></details>}
        <div className="space-y-2"><SectionLabel>Audit trail</SectionLabel>{selected.events.map((item) => <div key={item.id} className="freyr-inset px-3 py-2.5 text-[12px] text-ink-secondary"><div className="mb-1 flex flex-wrap items-center justify-between gap-2"><span className="font-medium text-ink">{item.eventType.startsWith("MODFLOW_") ? item.eventType.slice(8).replaceAll("_", " ") : item.eventType === "MILESTONE" ? "Milestone" : statusLabel[item.newStatus as SignalStatus] ?? "Update"}</span><time dateTime={item.createdAt}>{formatDateTime(item.createdAt, timezone, { short: true })}</time></div>{cleanCopy(item.note)}</div>)}</div>
      </div>}
    </ModalSheet>

  </div>;
}
