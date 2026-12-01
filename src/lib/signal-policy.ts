export const OPEN_SIGNAL_STATUSES = ["PENDING", "ACTIVE", "TP1_REACHED"] as const;
export const SIGNAL_STATUSES = [...OPEN_SIGNAL_STATUSES, "TP_HIT", "TP2_REACHED", "SL_HIT", "INVALIDATED", "EXPIRED", "CLOSED"] as const;
export type SignalStatus = typeof SIGNAL_STATUSES[number];

export function isOpenSignal(status: string) {
  return (OPEN_SIGNAL_STATUSES as readonly string[]).includes(status);
}

export function isTargetHit(status: string) {
  return status === "TP_HIT" || status === "TP2_REACHED";
}

export function nextSignalStatuses(_status: string): readonly SignalStatus[] {
  // Freyr no longer changes signal state. ModFlow owns the complete trade lifecycle.
  return [];
}

export const statusLabel: Record<SignalStatus, string> = {
  PENDING: "Pending",
  ACTIVE: "Active",
  TP1_REACHED: "Partial milestone",
  TP2_REACHED: "Take profit reached",
  TP_HIT: "Take profit reached",
  SL_HIT: "Stop loss reached",
  INVALIDATED: "Invalidated",
  EXPIRED: "Expired",
  CLOSED: "Closed by ModFlow",
};

export function shouldFailModFlowScan(rejected: Record<string, number>) {
  // Push delivery has its own durable retry queue. It must not make an already-persisted
  // signal scan look failed to ModFlow, or the outbox will replay the whole scan forever.
  return (rejected.USER_DELIVERY_ERROR ?? 0) > 0;
}

export function shouldReapStaleScanLock(holder: {
  state: string | null;
  stateAgeSeconds: number | null;
  queryAgeSeconds: number | null;
}) {
  // The route's maxDuration is 60 seconds. A lock held beyond 120 seconds cannot
  // belong to a healthy invocation and may be left behind by a timed-out function.
  return (holder.stateAgeSeconds ?? 0) >= 120 || (holder.queryAgeSeconds ?? 0) >= 120;
}

export function isExampleSignal(signal: { fingerprint: string; dataStatus: string }) {
  return signal.fingerprint.startsWith("seed-") || signal.dataStatus === "SIMULATED";
}
