import { clampMoney, addMoney } from "@/lib/money/math";

export type IncomeSample = {
  amount: number | string | null;
  date_iso?: string | null;
  note?: string | null;
  source_name?: string | null;
};

export type EarningsEstimate = {
  /** Average take-home across samples (paycheck-like). */
  avgTakeHome: number;
  /** Median take-home when enough samples. */
  medianTakeHome: number;
  /** Samples that look like paychecks (not tips/tiny deposits). */
  paycheckCount: number;
  /** Total hours when notes include Hours: X */
  totalHoursLogged: number;
  /** Paycheck rows that had hours. */
  hoursSampleCount: number;
  /** Approximate hourly rate from amount / hours. */
  hourlyRate: number | null;
  /** Assumed hours/week when estimating weekly (default 40 if unknown). */
  assumedHoursPerWeek: number;
  /** Approx weekly take-home from hourly * hours, or from paycheck cadence. */
  approxWeekly: number;
  /** Approx biweekly (2 weeks). */
  approxBiweekly: number;
  /** Approx monthly (avg of last samples scaled, or weekly * 4.33). */
  approxMonthly: number;
  /** Detected cadence in days between paychecks, if clear. */
  cadenceDays: number | null;
  /** Human summary for Ben. */
  summary: string;
};

function readHoursFromNote(note?: string | null): number | null {
  if (!note) return null;
  const m = note.match(/hours?\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
  if (!m) return null;
  const h = Number(m[1]);
  if (!Number.isFinite(h) || h <= 0 || h > 80) return null;
  return Math.round(h * 100) / 100;
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function detectCadenceDays(dates: string[]): number | null {
  if (dates.length < 2) return null;
  const sorted = [...dates].filter(Boolean).sort();
  const gaps: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const a = new Date(`${sorted[i - 1]}T00:00:00`).getTime();
    const b = new Date(`${sorted[i]}T00:00:00`).getTime();
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const days = Math.round((b - a) / (1000 * 60 * 60 * 24));
    if (days >= 5 && days <= 35) gaps.push(days);
  }
  if (gaps.length === 0) return null;
  const med = median(gaps);
  // Snap to common cadences
  if (med >= 6 && med <= 8) return 7;
  if (med >= 12 && med <= 16) return 14;
  if (med >= 26 && med <= 35) return 30;
  return Math.round(med);
}

/**
 * Estimate earning power from past income entries.
 * Prefers rows that look like take-home paychecks; uses Hours: in notes for hourly rate.
 */
export function estimateEarningsFromIncome(
  rows: IncomeSample[],
  opts?: { assumedHoursPerWeek?: number; minPaycheck?: number }
): EarningsEstimate {
  const assumedHoursPerWeek = opts?.assumedHoursPerWeek ?? 40;
  const minPaycheck = opts?.minPaycheck ?? 100;

  const paychecks = rows
    .map((r) => ({
      amount: clampMoney(r.amount),
      date_iso: (r.date_iso || "").slice(0, 10),
      hours: readHoursFromNote(r.note),
      source: (r.source_name || "").toLowerCase(),
    }))
    .filter((r) => r.amount >= minPaycheck)
    // Prefer labeled take-home / payroll-like names when mixed with tips
    .filter((r) => {
      if (!r.source) return true;
      if (/tip|refund|transfer|venmo|zelle|cash app/i.test(r.source) && r.amount < 200)
        return false;
      return true;
    });

  const amounts = paychecks.map((p) => p.amount);
  const avgTakeHome =
    amounts.length > 0 ? clampMoney(addMoney(amounts) / amounts.length) : 0;
  const medianTakeHome = clampMoney(median(amounts));

  const withHours = paychecks.filter((p) => p.hours != null && p.hours > 0);
  const totalHoursLogged = withHours.reduce((s, p) => s + (p.hours || 0), 0);
  let hourlyRate: number | null = null;
  if (withHours.length > 0 && totalHoursLogged > 0) {
    const totalPay = addMoney(withHours.map((p) => p.amount));
    hourlyRate = clampMoney(totalPay / totalHoursLogged);
  }

  const cadenceDays = detectCadenceDays(
    paychecks.map((p) => p.date_iso).filter(Boolean)
  );

  let approxWeekly = 0;
  if (hourlyRate != null && hourlyRate > 0) {
    approxWeekly = clampMoney(hourlyRate * assumedHoursPerWeek);
  } else if (avgTakeHome > 0 && cadenceDays) {
    approxWeekly = clampMoney((avgTakeHome / cadenceDays) * 7);
  } else if (avgTakeHome > 0) {
    // Default assumption: biweekly paycheck
    approxWeekly = clampMoney(avgTakeHome / 2);
  }

  const approxBiweekly = clampMoney(approxWeekly * 2);
  const approxMonthly = clampMoney(approxWeekly * 4.33);

  let summary = "Not enough paycheck history yet. Log a few take-home pays (with hours if you can).";
  if (paychecks.length > 0) {
    const parts: string[] = [];
    parts.push(
      `Avg take-home ~$${avgTakeHome.toFixed(0)} across ${paychecks.length} paycheck${paychecks.length === 1 ? "" : "s"}`
    );
    if (hourlyRate != null) {
      parts.push(`~$${hourlyRate.toFixed(2)}/hr from ${withHours.length} timed pay${withHours.length === 1 ? "" : "s"}`);
    }
    if (cadenceDays) {
      parts.push(
        cadenceDays === 14
          ? "looks biweekly"
          : cadenceDays === 7
            ? "looks weekly"
            : cadenceDays === 30
              ? "looks monthly"
              : `~every ${cadenceDays} days`
      );
    }
    parts.push(`≈ $${approxWeekly.toFixed(0)}/wk · $${approxMonthly.toFixed(0)}/mo`);
    summary = parts.join(" · ");
  }

  return {
    avgTakeHome,
    medianTakeHome,
    paycheckCount: paychecks.length,
    totalHoursLogged: Math.round(totalHoursLogged * 100) / 100,
    hoursSampleCount: withHours.length,
    hourlyRate,
    assumedHoursPerWeek,
    approxWeekly,
    approxBiweekly,
    approxMonthly,
    cadenceDays,
    summary,
  };
}

/** How many work-hours a dollar amount costs at the estimated rate. */
export function hoursToEarn(
  amount: number,
  hourlyRate: number | null
): number | null {
  if (!hourlyRate || hourlyRate <= 0) return null;
  const a = clampMoney(amount);
  if (a <= 0) return 0;
  return Math.round((a / hourlyRate) * 10) / 10;
}
