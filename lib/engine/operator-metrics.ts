export type OperatorMetrics = {
  id: "operator-metrics";
  recordsProcessed: number;
  protectedRecords: number;
  moneyProtectedByCurrency: Record<string, number>;
  hoursSaved: number;
  streakDays: number;
  lastCheckDate: string | null;
  lastCheckAt: number | null;
  totalComputeMs: number;
  updatedAt: number;
};

export const emptyOperatorMetrics = (): OperatorMetrics => ({
  id: "operator-metrics",
  recordsProcessed: 0,
  protectedRecords: 0,
  moneyProtectedByCurrency: {},
  hoursSaved: 0,
  streakDays: 0,
  lastCheckDate: null,
  lastCheckAt: null,
  totalComputeMs: 0,
  updatedAt: Date.now()
});

export function localDateKey(at = new Date()): string {
  const year = at.getFullYear();
  const month = String(at.getMonth() + 1).padStart(2, "0");
  const day = String(at.getDate()).padStart(2, "0");
  return year + "-" + month + "-" + day;
}

function isPreviousDay(previous: string, current: string): boolean {
  const parts = current.split("-").map(Number);
  const day = new Date(parts[0], parts[1] - 1, parts[2]);
  day.setDate(day.getDate() - 1);
  return localDateKey(day) === previous;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function lineItemSum(payload: Record<string, unknown>): number {
  if (!Array.isArray(payload.lineItems)) return 0;
  return payload.lineItems.reduce((sum: number, item: unknown) => {
    if (finite(item)) return sum + item;
    if (item && typeof item === "object") {
      const row = item as Record<string, unknown>;
      if (finite(row.amount)) return sum + row.amount;
      if (finite(row.quantity) && finite(row.unitPrice)) return sum + row.quantity * row.unitPrice;
    }
    return sum;
  }, 0);
}

export function protectedAmount(
  payload: Record<string, unknown>,
  checks: Array<{ label: string; detail: string; passed: boolean }>
): number {
  const failed = checks.filter((check) => !check.passed);
  const total = finite(payload.total) ? payload.total : finite(payload.amount) ? payload.amount : 0;
  const mathFailed = failed.some((check) => /math|line item|total/i.test(check.label));
  if (mathFailed) {
    const sum = lineItemSum(payload);
    const subtotal = finite(payload.subtotal) ? payload.subtotal : sum;
    const tax = finite(payload.tax) ? payload.tax : 0;
    return Math.max(0, total - (subtotal + tax));
  }
  const duplicateFailed = failed.some((check) => /duplicate/i.test(check.label));
  if (duplicateFailed) return Math.max(0, total);
  const riskFailed = failed.some((check) => /fraud|risk|trust/i.test(check.label));
  if (riskFailed) return Math.max(0, total);
  return 0;
}

export function advanceOperatorMetrics(
  current: OperatorMetrics,
  payload: Record<string, unknown>,
  status: string,
  checks: Array<{ label: string; detail: string; passed: boolean }>,
  elapsedMs: number,
  now = Date.now()
): OperatorMetrics {
  const today = localDateKey(new Date(now));
  const previous = current.lastCheckDate;
  const streakDays = previous === today
    ? Math.max(1, current.streakDays)
    : previous && isPreviousDay(previous, today)
      ? Math.max(1, current.streakDays) + 1
      : 1;
  const amount = status === "approved" ? 0 : protectedAmount(payload, checks);
  const currency = typeof payload.currency === "string" && /^[A-Z]{3}$/.test(payload.currency)
    ? payload.currency
    : "USD";
  const byCurrency = { ...current.moneyProtectedByCurrency };
  if (amount > 0) byCurrency[currency] = (byCurrency[currency] ?? 0) + amount;
  return {
    ...current,
    recordsProcessed: current.recordsProcessed + 1,
    protectedRecords: current.protectedRecords + (amount > 0 ? 1 : 0),
    moneyProtectedByCurrency: byCurrency,
    hoursSaved: current.hoursSaved + 2 / 60,
    streakDays,
    lastCheckDate: today,
    lastCheckAt: now,
    totalComputeMs: current.totalComputeMs + Math.max(0, elapsedMs),
    updatedAt: now
  };
}

export function operatorRank(recordsProcessed: number) {
  if (recordsProcessed >= 500) return { level: 4, title: "Autonomous Director", next: null as number | null, progress: 100 };
  if (recordsProcessed >= 100) return { level: 3, title: "Risk Controller", next: 500, progress: ((recordsProcessed - 100) / 400) * 100 };
  if (recordsProcessed >= 25) return { level: 2, title: "Operations Lead", next: 100, progress: ((recordsProcessed - 25) / 75) * 100 };
  return { level: 1, title: "Junior Auditor", next: 25, progress: (recordsProcessed / 25) * 100 };
}
