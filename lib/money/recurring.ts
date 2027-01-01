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

/** All biweekly dates in range, stepping 14 days from anchor.
 *  If anchor is missing, falls back to rangeStart so items still appear.
 */
export function expandBiweeklyInRange(
  anchorISO: string | null | undefined,
  rangeStart: Date,
  rangeEnd: Date
): string[] {
  let anchor = parseDateSafe(anchorISO);
  if (!anchor) {
    // No stored due date — still place a biweekly series from the range start
    // so the obligation is visible on the calendar.
    anchor = new Date(rangeStart);
  }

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
    // Prefer dueDate; if missing but dueDay exists, synthesize an anchor
    // on the nearest due day so expansion is not empty.
    let anchor = opts.dueDate;
    if (!anchor && dueDay && dueDay >= 1 && dueDay <= 31) {
      const y = opts.rangeStart.getFullYear();
      const m = opts.rangeStart.getMonth();
      const last = new Date(y, m + 1, 0).getDate();
      const synth = new Date(y, m, Math.min(dueDay, last), 12, 0, 0, 0);
      anchor = toISODate(synth);
    }
    return expandBiweeklyInRange(anchor, opts.rangeStart, opts.rangeEnd);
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
  /** Amount placed on each projected pay day. */
  avgAmount: number;
  perPayAmount: number;
  /** Typical take-home for a normal week (planning number). */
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

/** Monday-based week key YYYY-Www */
function weekKey(dateISO: string): string {
  const d = parseDateSafe(dateISO)!;
  const tmp = new Date(d);
  // ISO-ish: Monday start
  const day = (tmp.getDay() + 6) % 7; // Mon=0
  tmp.setDate(tmp.getDate() - day);
  return toISODate(tmp);
}

/**
 * Typical weekly take-home from recent history.
 *
 * Strategy matching "most weeks ~$840, occasionally $1100":
 * 1. Sum deposits by calendar week (Mon–Sun)
 * 2. Use last ~10 weeks with real money
 * 3. Prefer lower-middle of those weeks (not the high outlier weeks)
 * 4. Detect deposit cadence separately for calendar placement
 */
export function detectIncomeCadence(
  rows: { amount?: number | string | null; date_iso?: string | null }[],
  opts?: { windowDays?: number; maxWeeks?: number }
): IncomeCadence {
  const windowDays = opts?.windowDays ?? 84; // ~12 weeks
  const maxWeeks = opts?.maxWeeks ?? 10;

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

  // All recent deposit rows
  const deposits: { date: string; amount: number }[] = [];
  for (const r of rows) {
    const date = String(r.date_iso || "").slice(0, 10);
    const amount = Number(r.amount) || 0;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || amount <= 0) continue;
    const d = parseDateSafe(date);
    if (!d || d < cutoff) continue;
    deposits.push({ date, amount });
  }
  if (deposits.length === 0) return empty;

  deposits.sort((a, b) => a.date.localeCompare(b.date));

  // --- Weekly totals (what the user actually lives on) ---
  const byWeek = new Map<string, number>();
  for (const dep of deposits) {
    const k = weekKey(dep.date);
    byWeek.set(k, (byWeek.get(k) || 0) + dep.amount);
  }
  let weekTotals = [...byWeek.entries()]
    .map(([weekStart, amount]) => ({ weekStart, amount }))
    .filter((w) => w.amount >= 150) // skip empty/tip-only weeks
    .sort((a, b) => a.weekStart.localeCompare(b.weekStart))
    .slice(-maxWeeks);

  if (weekTotals.length === 0) return empty;

  const weekAmounts = weekTotals.map((w) => w.amount).sort((a, b) => a - b);
  // Prefer "typical" week: median of the lower 60% so occasional $1100 weeks
  // don't pull the plan number up to $1280.
  const typicalSlice = weekAmounts.slice(
    0,
    Math.max(1, Math.ceil(weekAmounts.length * 0.6))
  );
  let weeklyEquivalent = median(typicalSlice);
  // Soft ceiling: if median of all weeks is lower, use that; never invent higher
  const fullMedian = median(weekAmounts);
  weeklyEquivalent = Math.min(weeklyEquivalent, fullMedian);
  // Also never go above ~75th percentile of weeks (caps rare high weeks)
  const p75 =
    weekAmounts[Math.min(weekAmounts.length - 1, Math.floor(weekAmounts.length * 0.75))] ||
    fullMedian;
  weeklyEquivalent = Math.min(weeklyEquivalent, p75);
  weeklyEquivalent = Math.round(weeklyEquivalent * 100) / 100;

  // --- Deposit cadence (when money actually lands) ---
  const byDate = new Map<string, number>();
  for (const dep of deposits) {
    byDate.set(dep.date, (byDate.get(dep.date) || 0) + dep.amount);
  }
  const payDays = [...byDate.entries()]
    .map(([date, amount]) => ({ date, amount }))
    .filter((p) => p.amount >= Math.max(200, weeklyEquivalent * 0.4))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-8);

  const gaps: number[] = [];
  for (let i = 1; i < payDays.length; i++) {
    const a = parseDateSafe(payDays[i - 1].date)!;
    const b = parseDateSafe(payDays[i].date)!;
    const days = Math.round((b.getTime() - a.getTime()) / 86400000);
    if (days >= 5 && days <= 40) gaps.push(days);
  }

  let frequency: IncomeCadence["frequency"] = "weekly";
  if (gaps.length > 0) {
    const medGap = median(gaps);
    if (medGap >= 5 && medGap <= 9) frequency = "weekly";
    else if (medGap >= 10 && medGap <= 18) frequency = "biweekly";
    else if (medGap >= 25 && medGap <= 35) frequency = "monthly";
    else frequency = "weekly";
  }

  // Amount on each projected pay day
  let perPayAmount = weeklyEquivalent;
  if (frequency === "biweekly") perPayAmount = Math.round(weeklyEquivalent * 2 * 100) / 100;
  else if (frequency === "monthly")
    perPayAmount = Math.round(weeklyEquivalent * 4.33 * 100) / 100;

  const anchorISO =
    payDays.length > 0
      ? payDays[payDays.length - 1].date
      : weekTotals[weekTotals.length - 1].weekStart;

  return {
    frequency,
    avgAmount: perPayAmount,
    perPayAmount,
    weeklyEquivalent,
    anchorISO,
    sampleCount: weekTotals.length,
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
    dates = expandWeeklyInRange(cadence.anchorISO, rangeStart, rangeEnd);
  }

  const amount = cadence.perPayAmount;
  const anchor = cadence.anchorISO;
  return dates
    .filter((d) => !anchor || d > anchor)
    .map((date) => ({ date, amount }));
}
