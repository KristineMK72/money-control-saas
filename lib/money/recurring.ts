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

  // Walk back so we don't miss earlier dates in the range
  const cursor = new Date(anchor);
  cursor.setHours(12, 0, 0, 0);
  while (cursor > rangeStart) {
    cursor.setDate(cursor.getDate() - 14);
  }
  // Now cursor is on or before rangeStart; step forward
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
    // default: next same weekday as today is not enough — use rangeStart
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
  avgAmount: number;
  anchorISO: string | null;
  sampleCount: number;
};

/** Detect paycheck cadence from recent income dates. */
export function detectIncomeCadence(
  rows: { amount?: number | string | null; date_iso?: string | null }[]
): IncomeCadence {
  const cleaned = rows
    .map((r) => ({
      amount: Number(r.amount) || 0,
      date: String(r.date_iso || "").slice(0, 10),
    }))
    .filter((r) => r.amount >= 50 && /^\d{4}-\d{2}-\d{2}$/.test(r.date))
    .sort((a, b) => a.date.localeCompare(b.date));

  if (cleaned.length === 0) {
    return {
      frequency: "unknown",
      avgAmount: 0,
      anchorISO: null,
      sampleCount: 0,
    };
  }

  const amounts = cleaned.map((c) => c.amount);
  const avgAmount =
    amounts.reduce((s, n) => s + n, 0) / Math.max(amounts.length, 1);

  const gaps: number[] = [];
  for (let i = 1; i < cleaned.length; i++) {
    const a = parseDateSafe(cleaned[i - 1].date)!;
    const b = parseDateSafe(cleaned[i].date)!;
    const days = Math.round((b.getTime() - a.getTime()) / 86400000);
    if (days >= 5 && days <= 40) gaps.push(days);
  }

  let frequency: IncomeCadence["frequency"] = "unknown";
  if (gaps.length > 0) {
    const med = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
    if (med >= 5 && med <= 9) frequency = "weekly";
    else if (med >= 12 && med <= 18) frequency = "biweekly";
    else if (med >= 25 && med <= 35) frequency = "monthly";
  }

  return {
    frequency,
    avgAmount,
    anchorISO: cleaned[cleaned.length - 1].date,
    sampleCount: cleaned.length,
  };
}

/** Project future income dates in a range from detected cadence. */
export function expandProjectedIncome(
  cadence: IncomeCadence,
  rangeStart: Date,
  rangeEnd: Date
): { date: string; amount: number }[] {
  if (cadence.sampleCount === 0 || cadence.avgAmount <= 0) return [];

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
    // Unknown — still show next occurrence from last paycheck + 14 days as soft biweekly guess
    dates = expandBiweeklyInRange(cadence.anchorISO, rangeStart, rangeEnd);
  }

  // Don't project dates on/before the last logged paycheck (already in history)
  const anchor = cadence.anchorISO;
  return dates
    .filter((d) => !anchor || d > anchor)
    .map((date) => ({ date, amount: cadence.avgAmount }));
}
