export function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

export function parseDateSafe(dateISO?: string | null) {
  if (!dateISO) return null;
  const d = new Date(`${dateISO}T12:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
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

  // If anchor is far in the future, keep it
  if (anchor >= today) {
    return anchor.toISOString().slice(0, 10);
  }

  // Step forward in 14-day increments until on/after today
  const cursor = new Date(anchor);
  cursor.setHours(12, 0, 0, 0);
  while (cursor < today) {
    cursor.setDate(cursor.getDate() + 14);
  }
  return cursor.toISOString().slice(0, 10);
}

export type PayFrequency = "monthly" | "biweekly" | "once";

/**
 * Resolve the next due date for ledger storage.
 * - monthly: use due_day (from the chosen date) → next occurrence this/next month
 * - biweekly: roll forward every 14 days from the chosen date
 * - once: keep the exact date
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

  // monthly
  const day =
    dueDay ||
    (dueDate ? new Date(`${dueDate}T12:00:00`).getDate() : null) ||
    null;
  return getNextDueDateFromDay(day) || dueDate || null;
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
