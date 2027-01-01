export function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

export function parseDateSafe(dateISO?: string | null) {
  if (!dateISO) return null;
  const d = new Date(`${String(dateISO).slice(0, 10)}T12:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function toISODate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function getNextDueDateFromDay(dueDay?: number | null) {
  if (!dueDay || dueDay < 1 || dueDay > 31) return null;

  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = startOfToday();

  const lastDayThisMonth = new Date(year, month + 1, 0).getDate();
  const safeDayThisMonth = Math.min(dueDay, lastDayThisMonth);
  const thisMonthDue = new Date(year, month, safeDayThisMonth, 12, 0, 0, 0);

  if (thisMonthDue >= today) {
    return thisMonthDue.toISOString().slice(0, 10);
  }

  const nextMonthYear = month === 11 ? year + 1 : year;
  const nextMonth = month === 11 ? 0 : month + 1;
  const lastDayNextMonth = new Date(nextMonthYear, nextMonth + 1, 0).getDate();
  const safeDayNextMonth = Math.min(dueDay, lastDayNextMonth);
  const nextMonthDue = new Date(
    nextMonthYear,
    nextMonth,
    safeDayNextMonth,
    12,
    0,
    0,
    0
  );

  return nextMonthDue.toISOString().slice(0, 10);
}

/** Next biweekly due on or after today, stepping 14 days from an anchor date. */
export function getNextBiweeklyDue(anchorISO?: string | null) {
  const today = startOfToday();
  let anchor = parseDateSafe(anchorISO) || today;

  if (anchor >= today) {
    return toISODate(anchor);
  }

  const cursor = new Date(anchor);
  cursor.setHours(12, 0, 0, 0);
  while (cursor < today) {
    cursor.setDate(cursor.getDate() + 14);
  }
  return toISODate(cursor);
}

export type PayFrequency = "monthly" | "biweekly" | "weekly" | "once";

export function normalizeFrequency(
  raw?: string | null,
  isMonthly?: boolean | null
): PayFrequency {
  const s = String(raw || "")
    .toLowerCase()
    .trim();
  if (s === "biweekly" || s === "bi-weekly" || s === "every 2 weeks")
    return "biweekly";
  if (s === "weekly" || s === "every week") return "weekly";
  if (s === "once" || s === "one time" || s === "one-time") return "once";
  if (s === "monthly") return "monthly";
  if (isMonthly === false && s === "") return "biweekly";
  if (isMonthly === true) return "monthly";
  return "monthly";
}

/**
 * Resolve the next due date for ledger storage.
 */
export function resolveNextDueDate(opts: {
  frequency: PayFrequency;
  dueDate?: string | null;
  dueDay?: number | null;
}) {
  const { frequency, dueDate, dueDay } = opts;

  if (frequency === "once") {
    return dueDate || null;
  }

  if (frequency === "biweekly") {
    return getNextBiweeklyDue(dueDate);
  }

  if (frequency === "weekly") {
    return expandWeeklyFromAnchor(dueDate, startOfToday(), 1)[0] || dueDate || null;
  }

  const day =
    dueDay ||
    (dueDate ? new Date(`${dueDate}T12:00:00`).getDate() : null) ||
    null;
  return getNextDueDateFromDay(day) || dueDate || null;
}

/** All monthly due dates inside [rangeStart, rangeEnd] inclusive. */
export function expandMonthlyInRange(
  dueDay: number | null | undefined,
  rangeStart: Date,
  rangeEnd: Date,
  anchorISO?: string | null
): string[] {
  const day =
    dueDay ||
    (anchorISO ? parseDateSafe(anchorISO)?.getDate() : null) ||
    null;
  if (!day || day < 1 || day > 31) {
    const one = parseDateSafe(anchorISO);
    if (one && one >= rangeStart && one <= rangeEnd) return [toISODate(one)];
    return [];
  }

  const out: string[] = [];
  let y = rangeStart.getFullYear();
  let m = rangeStart.getMonth();
  const endY = rangeEnd.getFullYear();
  const endM = rangeEnd.getMonth();

  while (y < endY || (y === endY && m <= endM)) {
    const last = new Date(y, m + 1, 0).getDate();
    const d = new Date(y, m, Math.min(day, last), 12, 0, 0, 0);
    if (d >= rangeStart && d <= rangeEnd) out.push(toISODate(d));
    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
  }
  return out;
}

/** All biweekly dates in range, stepping 14 days from anchor. */
export function expandBiweeklyInRange(
  anchorISO: string | null | undefined,
  rangeStart: Date,
  rangeEnd: Date
): string[] {
  let anchor = parseDateSafe(anchorISO);
  if (!anchor) return [];

  const cursor = new Date(anchor);
  cursor.setHours(12, 0, 0, 0);
  while (cursor > rangeStart) {
    cursor.setDate(cursor.getDate() - 14);
  }
  while (cursor < rangeStart) {
    cursor.setDate(cursor.getDate() + 14);
  }

  const out: string[] = [];
  while (cursor <= rangeEnd) {
    out.push(toISODate(cursor));
    cursor.setDate(cursor.getDate() + 14);
  }
  return out;
}

export function expandWeeklyFromAnchor(
  anchorISO: string | null | undefined,
  rangeStart: Date,
  maxCount?: number
): string[] {
  let anchor = parseDateSafe(anchorISO);
  if (!anchor) {
    anchor = new Date(rangeStart);
  }
  const cursor = new Date(anchor);
  cursor.setHours(12, 0, 0, 0);
  while (cursor > rangeStart) {
    cursor.setDate(cursor.getDate() - 7);
  }
  while (cursor < rangeStart) {
    cursor.setDate(cursor.getDate() + 7);
  }
  const out: string[] = [];
  const limit = maxCount ?? 12;
  for (let i = 0; i < limit; i++) {
    out.push(toISODate(cursor));
    cursor.setDate(cursor.getDate() + 7);
  }
  return out;
}

export function expandWeeklyInRange(
  anchorISO: string | null | undefined,
  rangeStart: Date,
  rangeEnd: Date
): string[] {
  return expandWeeklyFromAnchor(anchorISO, rangeStart, 60).filter((iso) => {
    const d = parseDateSafe(iso);
    return d && d >= rangeStart && d <= rangeEnd;
  });
}

/** Expand obligation occurrences for a calendar month (or any range). */
export function expandObligationDates(opts: {
  frequency: PayFrequency;
  dueDate?: string | null;
  dueDay?: number | string | null;
  rangeStart: Date;
  rangeEnd: Date;
}): string[] {
  const freq = opts.frequency;
  const dueDay = opts.dueDay != null ? Number(opts.dueDay) : null;

  if (freq === "once") {
    const d = parseDateSafe(opts.dueDate);
    if (d && d >= opts.rangeStart && d <= opts.rangeEnd) return [toISODate(d)];
    return [];
  }
  if (freq === "biweekly") {
    return expandBiweeklyInRange(opts.dueDate, opts.rangeStart, opts.rangeEnd);
  }
  if (freq === "weekly") {
    return expandWeeklyInRange(opts.dueDate, opts.rangeStart, opts.rangeEnd);
  }
  return expandMonthlyInRange(
    dueDay,
    opts.rangeStart,
    opts.rangeEnd,
    opts.dueDate
  );
}

/** Rough monthly cost multiplier for budgeting. */
export function monthlyMultiplier(freq: PayFrequency): number {
  if (freq === "weekly") return 4.33;
  if (freq === "biweekly") return 2.17;
  if (freq === "once") return 1;
  return 1;
}

export function endOfWindow(daysFromNow: number) {
  const d = startOfToday();
  d.setDate(d.getDate() + daysFromNow);
  d.setHours(23, 59, 59, 999);
  return d;
}

export function endOfCurrentMonth() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
}

export function daysUntil(dateISO?: string | null) {
  const due = parseDateSafe(dateISO);
  if (!due) return null;
  const today = startOfToday();
  const diff = due.getTime() - today.getTime();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

export type IncomeCadence = {
  frequency: "weekly" | "biweekly" | "monthly" | "unknown";
  /** Typical amount per paycheck (recent median). */
  avgAmount: number;
  /** Same as avgAmount — kept for callers. */
  perPayAmount: number;
  /** Approximate weekly earnings from cadence. */
  weeklyEquivalent: number;
  anchorISO: string | null;
  sampleCount: number;
  windowDays: number;
};

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

/**
 * Detect paycheck cadence from **recent** income only.
 * - Last ~90 days (or last 8 pay events)
 * - Same-day deposits are summed into one paycheck
 * - Tiny tips/refunds filtered out; median of recent pay used (not all-time mean)
 */
export function detectIncomeCadence(
  rows: { amount?: number | string | null; date_iso?: string | null }[],
  opts?: { windowDays?: number; maxPays?: number }
): IncomeCadence {
  const windowDays = opts?.windowDays ?? 90;
  const maxPays = opts?.maxPays ?? 8;

  const empty: IncomeCadence = {
    frequency: "unknown",
    avgAmount: 0,
    perPayAmount: 0,
    weeklyEquivalent: 0,
    anchorISO: null,
    sampleCount: 0,
    windowDays,
  };

  const today = startOfToday();
  const cutoff = new Date(today);
  cutoff.setDate(cutoff.getDate() - windowDays);

  // Group by date so multiple deposit lines that day = one paycheck
  const byDate = new Map<string, number>();
  for (const r of rows) {
    const date = String(r.date_iso || "").slice(0, 10);
    const amount = Number(r.amount) || 0;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || amount <= 0) continue;
    const d = parseDateSafe(date);
    if (!d || d < cutoff) continue;
    byDate.set(date, (byDate.get(date) || 0) + amount);
  }

  let pays = [...byDate.entries()]
    .map(([date, amount]) => ({ date, amount }))
    .sort((a, b) => a.date.localeCompare(b.date));

  if (pays.length === 0) return empty;

  // Prefer substantial pays (real take-home). Keep top tier relative to recent max.
  const maxPay = Math.max(...pays.map((p) => p.amount));
  const floor = Math.max(200, maxPay * 0.35);
  let substantial = pays.filter((p) => p.amount >= floor);
  if (substantial.length === 0) substantial = pays;

  // Most recent N only — ignores old low DoorDash / short weeks
  substantial = substantial.slice(-maxPays);

  const amounts = substantial.map((p) => p.amount);
  const perPayAmount = Math.round(median(amounts) * 100) / 100;

  const gaps: number[] = [];
  for (let i = 1; i < substantial.length; i++) {
    const a = parseDateSafe(substantial[i - 1].date)!;
    const b = parseDateSafe(substantial[i].date)!;
    const days = Math.round((b.getTime() - a.getTime()) / 86400000);
    if (days >= 5 && days <= 40) gaps.push(days);
  }

  let frequency: IncomeCadence["frequency"] = "unknown";
  if (gaps.length > 0) {
    const medGap = median(gaps);
    if (medGap >= 5 && medGap <= 9) frequency = "weekly";
    else if (medGap >= 10 && medGap <= 18) frequency = "biweekly";
    else if (medGap >= 25 && medGap <= 35) frequency = "monthly";
  } else if (substantial.length === 1) {
    // One recent paycheck — assume biweekly ADP-style if amount looks like a full check
    frequency = perPayAmount >= 600 ? "biweekly" : "weekly";
  }

  let weeklyEquivalent = perPayAmount;
  if (frequency === "biweekly") weeklyEquivalent = perPayAmount / 2;
  else if (frequency === "monthly") weeklyEquivalent = perPayAmount / 4.33;
  else if (frequency === "unknown") {
    // Soft guess: if amount is large, treat as biweekly take-home
    if (perPayAmount >= 700) {
      frequency = "biweekly";
      weeklyEquivalent = perPayAmount / 2;
    } else {
      frequency = "weekly";
      weeklyEquivalent = perPayAmount;
    }
  }
  weeklyEquivalent = Math.round(weeklyEquivalent * 100) / 100;

  return {
    frequency,
    avgAmount: perPayAmount,
    perPayAmount,
    weeklyEquivalent,
    anchorISO: substantial[substantial.length - 1].date,
    sampleCount: substantial.length,
    windowDays,
  };
}

/** Project future income dates in a range from detected cadence. */
export function expandProjectedIncome(
  cadence: IncomeCadence,
  rangeStart: Date,
  rangeEnd: Date
): { date: string; amount: number }[] {
  if (cadence.sampleCount === 0 || cadence.perPayAmount <= 0) return [];

  let dates: string[] = [];
  if (cadence.frequency === "weekly") {
    dates = expandWeeklyInRange(cadence.anchorISO, rangeStart, rangeEnd);
  } else if (cadence.frequency === "biweekly") {
    dates = expandBiweeklyInRange(cadence.anchorISO, rangeStart, rangeEnd);
  } else if (cadence.frequency === "monthly") {
    const day = cadence.anchorISO
      ? parseDateSafe(cadence.anchorISO)?.getDate()
      : null;
    dates = expandMonthlyInRange(day, rangeStart, rangeEnd, cadence.anchorISO);
  } else {
    dates = expandBiweeklyInRange(cadence.anchorISO, rangeStart, rangeEnd);
  }

  const amount = cadence.perPayAmount;
  const anchor = cadence.anchorISO;
  return dates
    .filter((d) => !anchor || d > anchor)
    .map((date) => ({ date, amount }));
}
