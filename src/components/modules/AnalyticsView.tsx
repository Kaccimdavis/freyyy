"use client";

import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { Button, EmptyState, ErrorBanner, INPUT_CLS, ModalSheet, PageHero, PanelSkeleton, SectionLabel, SegmentedControl, cn, formatDateTime, formatMonthLabel, formatTimeAgo, OdometerValue } from "@/components/ui/primitives";
import { calendarDay, mondayOf, weekLabel } from "@/lib/performance";

type Period = "all" | "months" | "weeks" | "custom";
type Point = { time: string | null; value: number };
const PERIODS: Array<{ value: Period; label: string }> = [{ value: "all", label: "All" }, { value: "months", label: "Months" }, { value: "weeks", label: "Weeks" }, { value: "custom", label: "Custom" }];
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const integer = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const pips: Record<string, number> = { XAUUSD: .1, XAUFUT: .1, BTCUSD: 1, ETHUSD: .1, SOLUSD: .01, XRPUSD: .0001, EURUSD: .0001, GBPUSD: .0001, USDJPY: .01, US500: .25, NAS100: .25, US30: 1, DXY: .01 };
const instrument = (symbol: string) => /^[A-Z]{6}$/.test(symbol) ? `${symbol.slice(0, 3)}/${symbol.slice(3)}` : symbol;
const signedPips = (value: number) => value === 0 ? "0" : `${value > 0 ? "+" : "−"}${new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(Math.abs(value))} pips`;

function HistoryStat({ label, value, tone = "neutral" }: { label: string; value: ReactNode; tone?: "neutral" | "bull" | "bear" | "accent" }) {
  const color = tone === "bull" ? "text-bull" : tone === "bear" ? "text-bear" : "text-ink";
  return <div className="freyr-card flex min-h-[73px] min-w-0 flex-col items-center justify-center px-1.5 py-2.5 text-center sm:min-h-[91px]">
    <div className={cn("text-[clamp(11px,3.2vw,15px)] font-semibold leading-tight tracking-[-0.04em] tabular-nums", color)}>{typeof value === "string" || typeof value === "number" ? <OdometerValue value={value} /> : value}</div>
    <div className="mt-1 text-[9px] font-semibold uppercase leading-tight tracking-[0.075em] text-ink-secondary">{label}</div>
  </div>;
}

function Curve({ points, timezone }: { points: Point[]; timezone: string }) {
  const gradient = useId();
  const [focus, setFocus] = useState<number>();
  const total = points.at(-1)?.value ?? 0;
  const tone = total === 0 ? "var(--freyr-muted)" : total < 0 ? "var(--freyr-negative)" : "var(--freyr-positive)";
  const W = 410, H = 219, left = 55, right = 14, top = 14, bottom = 14;
  let lowest = 0, highest = 0;
  for (const point of points) { lowest = Math.min(lowest, point.value); highest = Math.max(highest, point.value); }
  const rawStep = Math.max((highest - lowest) / 4, .25);
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const step = ([1, 2, 2.5, 5, 10].find((tick) => tick * magnitude >= rawStep) ?? 10) * magnitude;
  const low = highest === lowest ? -2 * step : Math.floor(lowest / step) * step;
  const high = highest === lowest ? 2 * step : Math.ceil(highest / step) * step;
  const ticks = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, index) => high - index * step);
  const graphW = W - left - right, graphH = H - top - bottom;
  const x = (index: number) => left + index / Math.max(1, points.length - 1) * graphW;
  const y = (value: number) => top + (high - value) / (high - low) * graphH;
  const line = points.map((point, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(2)},${y(point.value).toFixed(2)}`).join(" ");
  const last = points.length - 1;
  const selected = focus === undefined ? undefined : points[Math.min(focus, last)];
  const selectedIndex = Math.min(focus ?? last, last);
  const axisText = (value: number) => Math.abs(value) >= 1000 ? compact.format(value) : step < 1 ? Number(value.toFixed(2)).toString() : integer.format(value);

  return <section className="freyr-panel px-3.5 pt-3.5 pb-3 sm:px-5 sm:pt-4.5" aria-label="Profit and loss">
    <div className="freyr-section-caption"><SectionLabel>Net P&L curve · Pips</SectionLabel><span className="text-[11px] font-semibold tabular-nums" style={{ color: tone }}>{last > 0 ? signedPips(selected?.value ?? total) : "—"}</span></div>
    {last < 1 ? <div className="flex min-h-[162px] items-center justify-center px-5 text-center text-[12px] text-ink-secondary">Record a trade to start the curve.</div> : <div className="mt-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full touch-pan-y rounded-lg" role="img" tabIndex={0} aria-label={`Cumulative journal profit and loss in pips, ending at ${signedPips(total)}. Use left and right arrows to inspect points.`}
        onPointerMove={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          const relative = (event.clientX - bounds.left) / bounds.width;
          setFocus(Math.max(0, Math.min(last, Math.round((relative * W - left) * last / graphW))));
        }} onPointerLeave={() => setFocus(undefined)} onBlur={() => setFocus(undefined)} onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault(); setFocus((prior) => Math.max(0, Math.min(last, (prior ?? last) + (event.key === "ArrowRight" ? 1 : -1))));
        }}>
        <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={tone} stopOpacity=".27" /><stop offset="1" stopColor={tone} stopOpacity=".015" /></linearGradient></defs>
        {ticks.map((tick) => <g key={tick}><line x1={left} y1={y(tick)} x2={W - right} y2={y(tick)} stroke="var(--freyr-line)" strokeDasharray="4 5" /><text x={left - 8} y={y(tick) + 3.8} fontSize={12} textAnchor="end" fill="var(--freyr-quiet)" className="tabular-nums">{axisText(tick)}</text></g>)}
        <path d={`${line} L${x(last)} ${y(low)} L${x(0)} ${y(low)} Z`} fill={`url(#${gradient})`} />
        <path d={line} stroke={tone} fill="none" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {points.length <= 65 && points.slice(0, -1).map((point, index) => <circle key={index} cx={x(index)} cy={y(point.value)} r="2.6" fill={tone} />)}
        <circle cx={x(last)} cy={y(total)} r="4.1" fill={tone} />
        {selected && <><line x1={x(selectedIndex)} x2={x(selectedIndex)} y1={top} y2={H - bottom} stroke="var(--freyr-muted)" opacity="0.62" strokeDasharray="3 4" /><circle cx={x(selectedIndex)} cy={y(selected.value)} r="4.5" fill={tone} stroke="var(--freyr-surface)" strokeWidth="1.5" /></>}
      </svg>
      <p className="min-h-4 px-0.5 text-[10.5px] text-ink-tertiary" aria-live="polite">{selected ? selected.time ? `${formatDateTime(selected.time, timezone, { short: true })} · ${signedPips(selected.value)}` : "Period opening · 0 pips" : "Cumulative journal P&L in pips"}</p>
    </div>}
  </section>;
}

interface PublishedSignal {
  id: number;
  symbol: string;
  direction: "BUY" | "SELL";
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  strategyName: string;
  status: string;
  publishedAt: string;
  closedAt: string | null;
  events: Array<{ eventType: string; observedPrice: number | null; createdAt: string }>;
}
const completedStatus = (status: string) => ["TP_HIT", "TP2_REACHED", "SL_HIT"].includes(status);
const signalExitPrice = (signal: PublishedSignal) => {
  const event = [...signal.events].reverse().find((item) =>
    item.eventType === "MODFLOW_TP_HIT" || item.eventType === "MODFLOW_SL_HIT"
  );
  const observed = Number(event?.observedPrice);
  return Number.isFinite(observed) && observed > 0
    ? observed
    : signal.status === "SL_HIT" ? signal.stopLoss : signal.takeProfit;
};
const signalPips = (signal: PublishedSignal) => {
  const pipSize = pips[signal.symbol];
  if (!completedStatus(signal.status) || !pipSize) return null;
  const exit = signalExitPrice(signal);
  const move = signal.direction === "SELL" ? signal.entryPrice - exit : exit - signal.entryPrice;
  return move / pipSize;
};

export function AnalyticsView({ timezone, navigation }: { timezone: string; navigation?: ReactNode; onJournal: () => void }) {
  const [entries, setEntries] = useState<PublishedSignal[]>();
  const [error, setError] = useState("");
  const [mode, setMode] = useState<Period>("months");
  const [month, setMonth] = useState("");
  const [week, setWeek] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [selectedTrade, setSelectedTrade] = useState<PublishedSignal | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setError("");
    try {
      const response = await fetch("/api/signals", { cache: "no-store", signal });
      if (!response.ok) throw new Error("Could not load published signals.");
      const data: { signals: PublishedSignal[] } = await response.json();
      if (!signal?.aborted) setEntries(data.signals);
    } catch (err) { if (!signal?.aborted) setError(err instanceof Error ? err.message : "Could not load published signals."); }
  }, []);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);

  const dated = useMemo(() => (entries ?? []).map((entry) => ({
    entry,
    day: calendarDay(completedStatus(entry.status) ? entry.closedAt ?? entry.publishedAt : entry.publishedAt, timezone),
  })).filter(({ day }) => !!day), [entries, timezone]);
  const today = calendarDay(Date.now(), timezone);
  const months = [...new Set([today.slice(0, 7), ...dated.map(({ day }) => day.slice(0, 7))])].sort().reverse();
  const weeks = [...new Set([mondayOf(today), ...dated.map(({ day }) => mondayOf(day))])].sort().reverse();
  const monthValue = months.includes(month) ? month : dated[0]?.day.slice(0, 7) ?? months[0];
  const weekValue = weeks.includes(week) ? week : dated[0] ? mondayOf(dated[0].day) : weeks[0];
  const invalidRange = mode === "custom" && !!from && !!to && from > to;
  const filtered = useMemo(() => invalidRange ? [] : dated.filter(({ day }) => mode === "all" ? true : mode === "months" ? day.startsWith(monthValue) : mode === "weeks" ? mondayOf(day) === weekValue : (!from || day >= from) && (!to || day <= to)).map(({ entry }) => entry).filter((entry) => completedStatus(entry.status)), [dated, invalidRange, mode, monthValue, weekValue, from, to]);
  const completed = useMemo(() => filtered.filter((entry) => completedStatus(entry.status)), [filtered]);
  const wins = completed.filter((entry) => ["TP_HIT", "TP2_REACHED"].includes(entry.status)).length;
  const losses = completed.filter((entry) => entry.status === "SL_HIT").length;
  const winRate = wins + losses > 0 ? Math.round((wins / (wins + losses)) * 100) : null;
  const netPips = completed.reduce((total, entry) => total + (signalPips(entry) ?? 0), 0);
  const points = useMemo(() => {
    let accumulated = 0;
    let activeMonth = "";
    const curve: Point[] = [{ time: null, value: 0 }];
    for (const entry of [...completed].reverse()) {
      const tradeTime = entry.closedAt ?? entry.publishedAt;
      const entryMonth = calendarDay(tradeTime, timezone).slice(0, 7);
      if (activeMonth && entryMonth !== activeMonth) {
        accumulated = 0;
        curve.push({ time: null, value: 0 });
      }
      activeMonth = entryMonth;
      accumulated += signalPips(entry) ?? 0;
      curve.push({ time: tradeTime, value: accumulated });
    }
    return curve;
  }, [completed, timezone]);

  return <div className="freyr-primary-view">
    <PageHero title="History" description="Browse your closed trades by month, week, or a custom range." actions={navigation} />
    <SegmentedControl options={PERIODS} value={mode} onChange={(value) => { setMode(value); setShowAll(false); }} ariaLabel="History date range" />
    {mode === "custom" ? <div className="grid grid-cols-2 gap-3">
      <label className="min-w-0"><span className="freyr-label">From</span><input type="date" value={from} max={to || undefined} onChange={(event) => { setFrom(event.target.value); setShowAll(false); }} className={INPUT_CLS + " block w-full min-w-0"} /></label>
      <label className="min-w-0"><span className="freyr-label">To</span><input type="date" value={to} min={from || undefined} onChange={(event) => { setTo(event.target.value); setShowAll(false); }} className={INPUT_CLS + " block w-full min-w-0"} /></label>
    </div> : <div className="flex gap-2 overflow-x-auto pb-1" aria-label={mode === "months" ? "Choose month" : "Choose week"}>
      {(mode === "months" ? months : weeks).slice(0, 8).map((value) => {
        const active = (mode === "months" ? monthValue : weekValue) === value;
        return <button key={value} type="button" onClick={() => { (mode === "months" ? setMonth : setWeek)(value); setShowAll(false); }} aria-pressed={active}
          className={cn("shrink-0 rounded-full border px-4 py-2 text-[12px] font-medium transition-colors", active ? "border-accent/45 bg-accent/10 text-ink" : "border-outline bg-inset text-ink-secondary hover:text-ink")}>
          {mode === "months" ? formatMonthLabel(value).replace(/\s+\d{4}$/, "") : weekLabel(value)}
        </button>;
      })}
    </div>}
    {error && <ErrorBanner message={error} onRetry={() => void load()} />}
    {!entries && !error ? <PanelSkeleton rows={6} /> : invalidRange ? <ErrorBanner message="The end date must be on or after the start date." /> : entries && <>
      <section className="space-y-2.5" aria-label="Period performance">
        <SectionLabel>{mode === "all" ? "All history" : mode === "months" ? formatMonthLabel(monthValue) : mode === "weeks" ? weekLabel(weekValue) : "Custom period"}</SectionLabel>
        <div className="grid grid-cols-3 gap-2"><HistoryStat label="Win rate" value={winRate === null ? "0%" : String(winRate) + "%"} tone="accent" /><HistoryStat label="Net P&L" value={signedPips(netPips)} tone={netPips < 0 ? "bear" : netPips > 0 ? "bull" : "neutral"} /><HistoryStat label="Trades" value={completed.length} /></div>
      </section>
      <Curve key={`${mode}-${monthValue}-${weekValue}-${from}-${to}`} points={points} timezone={timezone} />
      <section className="space-y-2.5" aria-label="Closed trades">
        <SectionLabel>Closed trades</SectionLabel>
        {filtered.length === 0 ? <EmptyState title="No closed trades in this period" description="Completed trades will appear here." /> : <>
          <ul className="space-y-2">{(showAll ? filtered : filtered.slice(0, 12)).map((entry) => {
            const move = signalPips(entry);
            const positive = move !== null && move > 0, negative = move !== null && move < 0;
            const Glyph = positive ? ArrowUpRight : negative ? ArrowDownRight : Minus;
            const stamp = completedStatus(entry.status) ? entry.closedAt ?? entry.publishedAt : entry.publishedAt;
            const label = entry.status === "TP_HIT" || entry.status === "TP2_REACHED" ? "TP HIT"
              : entry.status === "SL_HIT" ? "SL HIT"
              : entry.status === "EXPIRED" ? "EXPIRED"
              : entry.status === "ACTIVE" ? "ACTIVE" : "PENDING";
            const shareText = `Freyr trade result: ${instrument(entry.symbol)} ${entry.direction} · Entry $<OdometerValue value={entry.entryPrice.toFixed(2)} /> · ${signedPips(move ?? 0)}`;
            return <li key={entry.id}>
              <article className="freyr-panel overflow-hidden p-2.5 sm:p-3">
                <button type="button" onClick={() => setSelectedTrade(entry)}
                  aria-label={"View " + label + " details for " + instrument(entry.symbol) + " " + entry.direction}
                  className="block w-full text-left">
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0">
                      <strong className="block truncate text-[15px] font-bold leading-tight tracking-tight text-ink sm:text-[16px]">{instrument(entry.symbol).replace("/", "")}</strong>
                      <span className="mt-0.5 block text-[10px] text-ink-secondary">Gold / USD</span>
                    </span>
                    <span className={cn("shrink-0 rounded-full border px-2.5 py-1 text-[9px] font-bold tracking-[0.08em]",
                      entry.direction === "BUY" ? "border-bull/30 bg-bull/10 text-bull" : "border-bear/30 bg-bear/10 text-bear")}>{entry.direction}</span>
                  </span>
                  <span className="mt-2.5 flex items-center justify-between gap-2">
                    <span className="min-w-0 text-[11px] text-ink-secondary">Entry <strong className="font-mono font-semibold text-ink"><OdometerValue value={entry.entryPrice.toFixed(2)} /></strong></span>
                    <span className={cn("shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold tabular-nums",
                      positive ? "border-bull/30 bg-bull/10 text-bull" : negative ? "border-bear/30 bg-bear/10 text-bear" : "border-outline text-ink-secondary")}>
                      {move === null ? "—" : signedPips(move)}
                    </span>
                  </span>
                  <span className="mt-2.5 block border-t border-outline/70 pt-1.5 text-[9px] font-semibold uppercase tracking-[0.12em] text-ink-tertiary">
                    {label} · {formatTimeAgo(stamp)}
                  </span>
                </button>
                {positive && <div className="mt-2 flex justify-end border-t border-outline/70 pt-2">
                  <button type="button" onClick={async () => {
                    try {
                      if (typeof navigator !== "undefined" && navigator.share) await navigator.share({ title: "Freyr trade win", text: shareText });
                      else if (typeof navigator !== "undefined" && navigator.clipboard) await navigator.clipboard.writeText(shareText);
                    } catch { /* Share sheet dismissed or unavailable. */ }
                  }} className="freyr-button freyr-button-secondary min-h-8 px-2.5 text-[10px] font-semibold">
                    Share this win
                  </button>
                </div>}
              </article>
            </li>;
          })}</ul>
          {filtered.length > 12 && !showAll && <Button variant="secondary" size="sm" onClick={() => setShowAll(true)}>Show all trades</Button>}
        </>}
      </section>
    </>}
    <ModalSheet open={!!selectedTrade} onClose={() => setSelectedTrade(null)}
      title={selectedTrade ? (selectedTrade.status === "SL_HIT" ? "Stop loss" : "Take profit") + " · " + instrument(selectedTrade.symbol) + " " + selectedTrade.direction : "Trade details"}
      subtitle={selectedTrade?.closedAt ? "Closed " + formatDateTime(selectedTrade.closedAt, timezone) : undefined}>
      {selectedTrade && (() => {
        const result = signalPips(selectedTrade) ?? 0;
        const exit = signalExitPrice(selectedTrade);
        const fields: Array<[string, string]> = [
          ["Entry", selectedTrade.entryPrice.toFixed(2)],
          ["Stop loss", selectedTrade.stopLoss.toFixed(2)],
          ["Take profit", selectedTrade.takeProfit.toFixed(2)],
          ["Exit price", exit.toFixed(2)],
          ["Result", selectedTrade.status === "SL_HIT" ? "Stop loss" : "Take profit"],
          ["Net pips", signedPips(result)],
          ["Opened", formatDateTime(selectedTrade.publishedAt, timezone)],
          ["Closed", selectedTrade.closedAt ? formatDateTime(selectedTrade.closedAt, timezone) : "—"],
        ];
        return <div className="grid grid-cols-2 gap-3">
          {fields.map(([label, value]) => <div key={label} className="rounded-xl border border-ink/[0.08] bg-inset px-3 py-2.5">
            <p className="text-[9px] font-semibold uppercase tracking-wider text-ink-tertiary">{label}</p>
            <p className="mt-1 break-words text-[12px] font-semibold tabular-nums text-ink"><OdometerValue value={value} /></p>
          </div>)}
        </div>;
      })()}
    </ModalSheet>
  </div>;
}
