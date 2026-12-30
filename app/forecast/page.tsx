"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { getForecast } from "@/lib/ben/forecast";
import { clampMoney, money, addMoney } from "@/lib/money/math";
import {
  estimateEarningsFromIncome,
  hoursToEarn,
} from "@/lib/money/earningsEstimate";
import {
  prioritizeMoneyItems,
  type PriorityInput,
} from "@/lib/money/priorityV2";
import { daysUntil, currentMonthStartISO } from "@/lib/money/dates";

const OBSERVATORY_BG = "/3F884A47-5FC6-4FEC-8F4C-7EF673CB444F.png";

type TrendRow = {
  month: string;
  label: string;
  income: number;
  spend: number;
  net: number;
};

type UpcomingRow = {
  id: string;
  type: "bill" | "debt";
  name: string;
  amount: number;
  due: string | null;
  days: number | null;
  reasons: string[];
  hoursCost: number | null;
  paid: boolean;
};

function monthStart(offset = 0) {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth() + offset, 1);
}

function isoDate(d: Date) {
  return d.toISOString().slice(0, 10);
}

function monthKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
}

function monthLabel(d: Date) {
  return d.toLocaleDateString(undefined, { month: "short" });
}

function getMonthTiming() {
  const today = new Date();
  const daysElapsed = today.getDate();
  const daysTotal = new Date(
    today.getFullYear(),
    today.getMonth() + 1,
    0
  ).getDate();
  const daysLeft = Math.max(daysTotal - daysElapsed, 0);
  const weeksInMonth = daysTotal / 7;
  return { daysElapsed, daysTotal, daysLeft, weeksInMonth };
}

function Metric({
  icon,
  label,
  value,
  color = "#c9a84c",
}: {
  icon: string;
  label: string;
  value: string;
  color?: string;
}) {
  return (
    <div className="border-b border-[#c9a84c]/20 p-4 text-center last:border-r-0 sm:border-b-0 sm:border-r">
      <div className="text-3xl">{icon}</div>
      <p className="mt-2 text-xs uppercase tracking-widest text-[#d6c09a]">
        {label}
      </p>
      <p className="mt-1 text-2xl font-bold" style={{ color }}>
        {value}
      </p>
    </div>
  );
}

export default function ForecastPage() {
  const router = useRouter();
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);

  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [showBenNotice, setShowBenNotice] = useState(false);
  const [trend, setTrend] = useState<TrendRow[]>([]);
  const [upcoming, setUpcoming] = useState<UpcomingRow[]>([]);
  const [earningsSummary, setEarningsSummary] = useState("");
  const [hourlyRate, setHourlyRate] = useState<number | null>(null);
  const [approxWeekly, setApproxWeekly] = useState(0);
  const [approxMonthly, setApproxMonthly] = useState(0);
  const [paycheckCount, setPaycheckCount] = useState(0);
  const [cushion, setCushion] = useState(0);

  const [breakdown, setBreakdown] = useState({
    income: 0,
    bills: 0,
    debtMinimums: 0,
    historicalSpend: 0,
    monthlyNeed: 0,
    weeklyNeed: 0,
    dailyNeed: 0,
    remainingNeed: 0,
    daysTotal: 0,
    daysElapsed: 0,
    daysLeft: 0,
  });

  const forecast = getForecast({
    name: null,
    timeframeLabel: "This Month",
    totalNeeded: breakdown.monthlyNeed,
    incomeSoFar: breakdown.income,
    daysElapsed: breakdown.daysElapsed || 1,
    daysTotal: breakdown.daysTotal || 30,
  });

  useEffect(() => {
    async function loadData() {
      setLoading(true);
      setMessage("");

      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError) {
        setMessage(sessionError.message);
        setLoading(false);
        return;
      }

      if (!session?.user) {
        setMessage("Please log in to view your forecast.");
        setLoading(false);
        return;
      }

      const userId = session.user.id;
      const nowStart = monthStart(0);
      const nextStart = monthStart(1);
      const firstTrendMonth = monthStart(-5);
      const monthStartIso = currentMonthStartISO();

      const [incomeRes, spendRes, billsRes, debtsRes, paymentsRes] =
        await Promise.all([
          supabase
            .from("income_entries")
            .select("amount, date_iso, note, source_name")
            .eq("user_id", userId)
            .gte("date_iso", isoDate(firstTrendMonth))
            .lt("date_iso", isoDate(nextStart)),

          supabase
            .from("spend_entries")
            .select("amount, date_iso")
            .eq("user_id", userId)
            .gte("date_iso", isoDate(firstTrendMonth))
            .lt("date_iso", isoDate(nextStart)),

          supabase
            .from("bills")
            .select(
              "id, name, target, monthly_target, due_date, due, due_day, category, kind, focus"
            )
            .eq("user_id", userId),

          supabase
            .from("debts")
            .select(
              "id, name, balance, min_payment, monthly_min_payment, due_date, due_day, apr"
            )
            .eq("user_id", userId),

          supabase
            .from("payments")
            .select("bill_id, debt_id, date_iso, amount")
            .eq("user_id", userId)
            .gte("date_iso", monthStartIso),
        ]);

      if (incomeRes.error) setMessage(incomeRes.error.message);
      if (spendRes.error) setMessage(spendRes.error.message);
      if (billsRes.error) setMessage(billsRes.error.message);
      if (debtsRes.error) setMessage(debtsRes.error.message);

      const incomeRows = incomeRes.data || [];
      const spendRows = spendRes.data || [];
      const payments = paymentsRes.data || [];

      const earnings = estimateEarningsFromIncome(incomeRows);
      setEarningsSummary(earnings.summary);
      setHourlyRate(earnings.hourlyRate);
      setApproxWeekly(earnings.approxWeekly);
      setApproxMonthly(earnings.approxMonthly);
      setPaycheckCount(earnings.paycheckCount);

      const currentIncome = addMoney(
        incomeRows
          .filter((r) => r.date_iso >= isoDate(nowStart))
          .map((r) => clampMoney(r.amount))
      );

      const currentSpend = addMoney(
        spendRows
          .filter((r) => r.date_iso >= isoDate(nowStart))
          .map((r) => clampMoney(r.amount))
      );

      const monthlyBills = addMoney(
        (billsRes.data || []).map((b) =>
          clampMoney(b.monthly_target ?? b.target)
        )
      );

      const debtMinimums = addMoney(
        (debtsRes.data || []).map((d) =>
          clampMoney(d.monthly_min_payment ?? d.min_payment)
        )
      );

      const months: TrendRow[] = Array.from({ length: 6 }, (_, i) => {
        const start = monthStart(i - 5);
        const end = monthStart(i - 4);
        const startIso = isoDate(start);
        const endIso = isoDate(end);

        const income = addMoney(
          incomeRows
            .filter((r) => r.date_iso >= startIso && r.date_iso < endIso)
            .map((r) => clampMoney(r.amount))
        );

        const spend = addMoney(
          spendRows
            .filter((r) => r.date_iso >= startIso && r.date_iso < endIso)
            .map((r) => clampMoney(r.amount))
        );

        return {
          month: monthKey(start),
          label: monthLabel(start),
          income,
          spend,
          net: income - spend,
        };
      });

      const pastSpendMonths = months.slice(0, 5).filter((m) => m.spend > 0);
      const avgHistoricalSpend =
        pastSpendMonths.length > 0
          ? clampMoney(
              addMoney(pastSpendMonths.map((m) => m.spend)) /
                pastSpendMonths.length
            )
          : currentSpend;

      const { daysElapsed, daysTotal, daysLeft, weeksInMonth } =
        getMonthTiming();

      const fixedNeed = clampMoney(monthlyBills + debtMinimums);
      const monthlyNeed = clampMoney(fixedNeed + avgHistoricalSpend);
      const dailyNeed = clampMoney(monthlyNeed / daysTotal);
      const weeklyNeed = clampMoney(monthlyNeed / weeksInMonth);
      const remainingNeed = clampMoney(
        Math.max(monthlyNeed - currentIncome, 0)
      );

      const cushionVal = clampMoney(
        earnings.approxMonthly - fixedNeed
      );
      setCushion(cushionVal);

      // Priority list for tight-money decisions
      const priorityInputs: PriorityInput[] = [
        ...(billsRes.data || []).map((b) => ({
          id: b.id,
          type: "bill" as const,
          name: b.name,
          amount: b.monthly_target ?? b.target,
          due_date: b.due_date,
          due: b.due,
          due_day: b.due_day,
          category: b.category,
          kind: b.kind,
          focus: b.focus,
          is_paid_this_month: payments.some(
            (p) => p.bill_id === b.id && p.date_iso >= monthStartIso
          ),
        })),
        ...(debtsRes.data || []).map((d) => ({
          id: d.id,
          type: "debt" as const,
          name: d.name,
          amount: d.monthly_min_payment ?? d.min_payment,
          balance: d.balance,
          due_date: d.due_date,
          due_day: d.due_day,
          apr: d.apr,
          focus: null,
          is_paid_this_month: payments.some(
            (p) => p.debt_id === d.id && p.date_iso >= monthStartIso
          ),
        })),
      ];

      const ranked = prioritizeMoneyItems(priorityInputs);
      const upcomingRows: UpcomingRow[] = ranked.map((r) => ({
        id: r.item.id,
        type: r.item.type,
        name: r.item.name || (r.item.type === "bill" ? "Bill" : "Debt"),
        amount: r.amount,
        due: r.resolvedDueDate,
        days: r.daysUntilDue,
        reasons: r.reasons,
        hoursCost: hoursToEarn(r.amount, earnings.hourlyRate),
        paid: Boolean(r.item.is_paid_this_month),
      }));

      setUpcoming(upcomingRows);
      setTrend(months);

      setBreakdown({
        income: currentIncome,
        bills: monthlyBills,
        debtMinimums,
        historicalSpend: avgHistoricalSpend,
        monthlyNeed,
        weeklyNeed,
        dailyNeed,
        remainingNeed,
        daysTotal,
        daysElapsed,
        daysLeft,
      });

      setLoading(false);
    }

    void loadData();
  }, [supabase]);

  const nextTwoWeeks = useMemo(
    () =>
      upcoming.filter((u) => {
        if (u.paid) return false;
        if (u.days === null) return true;
        return u.days <= 14;
      }),
    [upcoming]
  );

  const nextTwoWeeksTotal = useMemo(
    () => addMoney(nextTwoWeeks.map((u) => u.amount)),
    [nextTwoWeeks]
  );

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-black">
        <p className="font-cinzel text-[#c9a84c]">
          Ben is consulting the stars…
        </p>
      </div>
    );
  }

  const isOnTrack = forecast.projectedOnTrack;
  const progressPct =
    breakdown.monthlyNeed > 0
      ? Math.min(
          Math.round((breakdown.income / breakdown.monthlyNeed) * 100),
          100
        )
      : 0;

  const tightMoney =
    cushion < 0 || nextTwoWeeksTotal > approxWeekly * 1.25;

  return (
    <main
      className="min-h-screen bg-black text-[#f5e6c8]"
      style={{ fontFamily: "EB Garamond, serif" }}
    >
      <section className="relative mx-auto max-w-5xl">
        <img
          src={OBSERVATORY_BG}
          alt="Observatory Forecast"
          className="block h-auto w-full"
        />

        <button
          onClick={() => router.push("/world")}
          className="absolute left-4 top-4 rounded-full px-4 py-2 text-sm"
          style={{
            background: "rgba(0,0,0,.72)",
            border: "1px solid rgba(201,168,76,.45)",
          }}
        >
          ← Back to Town
        </button>

        <button
          onClick={() => setShowBenNotice(true)}
          className="absolute right-4 top-4 rounded-full px-4 py-2 text-sm"
          style={{
            background: "rgba(0,0,0,.72)",
            border: "1px solid rgba(201,168,76,.45)",
          }}
        >
          Ben&apos;s Forecast
        </button>
      </section>

      <section className="relative z-10 mx-auto max-w-5xl px-4 pb-28 -mt-3 sm:-mt-10">
        <div
          className="rounded-3xl p-4 sm:p-5"
          style={{
            background:
              "linear-gradient(180deg, rgba(8,5,3,.94), rgba(0,0,0,.99))",
            border: "1px solid rgba(201,168,76,.35)",
            boxShadow: "0 -30px 80px rgba(0,0,0,.9)",
          }}
        >
          <div className="mb-5 text-center">
            <p className="font-cinzel text-xs uppercase tracking-[0.35em] text-[#c9a84c]">
              AskBen Observatory
            </p>
            <h1 className="font-cinzel text-4xl font-bold text-[#f5e6c8]">
              The Observatory Forecast
            </h1>
            <p className="text-sm italic text-[#d6c09a]">
              Earnings power, upcoming bills, and what to protect when money is
              tight.
            </p>
          </div>

          {message && (
            <div
              className="mb-4 rounded-xl px-4 py-3 text-center text-sm text-[#c9a84c]"
              style={{
                background: "rgba(201,168,76,.12)",
                border: "1px solid rgba(201,168,76,.35)",
              }}
            >
              ✦ {message}
            </div>
          )}

          {/* Earnings power from past pay */}
          <div
            className="mb-5 rounded-2xl p-5"
            style={{
              border: "1px solid rgba(201,168,76,.35)",
              background: "rgba(0,0,0,.55)",
            }}
          >
            <h2 className="mb-1 font-cinzel text-lg font-bold text-[#c9a84c]">
              Your earning power
            </h2>
            <p className="mb-4 text-sm text-[#d6c09a]">{earningsSummary}</p>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-black/40 p-3 text-center">
                <p className="text-xs uppercase tracking-widest text-[#9a7d5a]">
                  Hourly ≈
                </p>
                <p className="text-xl font-bold text-[#f5e6c8]">
                  {hourlyRate != null ? money(hourlyRate) : "—"}
                </p>
              </div>
              <div className="rounded-xl bg-black/40 p-3 text-center">
                <p className="text-xs uppercase tracking-widest text-[#9a7d5a]">
                  Weekly ≈
                </p>
                <p className="text-xl font-bold text-[#4ade80]">
                  {money(approxWeekly)}
                </p>
              </div>
              <div className="rounded-xl bg-black/40 p-3 text-center">
                <p className="text-xs uppercase tracking-widest text-[#9a7d5a]">
                  Monthly ≈
                </p>
                <p className="text-xl font-bold text-[#4ade80]">
                  {money(approxMonthly)}
                </p>
              </div>
              <div className="rounded-xl bg-black/40 p-3 text-center">
                <p className="text-xs uppercase tracking-widest text-[#9a7d5a]">
                  Cushion vs fixed bills
                </p>
                <p
                  className="text-xl font-bold"
                  style={{ color: cushion >= 0 ? "#4ade80" : "#f87171" }}
                >
                  {money(cushion)}
                </p>
              </div>
            </div>

            {paycheckCount < 2 && (
              <p className="mt-3 text-xs italic text-[#9a7d5a]">
                Tip: scan ADP Statements so Ben gets take-home + hours — hourly
                rate gets sharper with each paycheck.
              </p>
            )}
          </div>

          <div
            className="mb-5 rounded-2xl p-5 text-center"
            style={{
              background: isOnTrack
                ? "rgba(74,222,128,.08)"
                : "rgba(248,113,113,.08)",
              border: `1px solid ${
                isOnTrack
                  ? "rgba(74,222,128,.35)"
                  : "rgba(248,113,113,.35)"
              }`,
            }}
          >
            <p className="font-cinzel text-xs uppercase tracking-widest text-[#9a7d5a]">
              Monthly Status
            </p>
            <p
              className="font-cinzel text-4xl font-bold"
              style={{ color: isOnTrack ? "#4ade80" : "#f87171" }}
            >
              {isOnTrack ? "On Track ✦" : "Behind ⚠"}
            </p>
            <p className="text-sm italic text-[#d6c09a]">
              {progressPct}% of monthly need covered so far
            </p>
          </div>

          <div
            className="mb-6 grid grid-cols-1 overflow-hidden rounded-2xl sm:grid-cols-3"
            style={{
              border: "1px solid rgba(201,168,76,.4)",
              background: "rgba(0,0,0,.58)",
            }}
          >
            <Metric
              icon="☀️"
              label="Daily Needed"
              value={money(breakdown.dailyNeed)}
            />
            <Metric
              icon="🌙"
              label="Weekly Needed"
              value={money(breakdown.weeklyNeed)}
            />
            <Metric
              icon="⭐"
              label="Monthly Needed"
              value={money(breakdown.monthlyNeed)}
            />
          </div>

          <div
            className="mb-6 grid grid-cols-2 overflow-hidden rounded-2xl sm:grid-cols-4"
            style={{
              border: "1px solid rgba(201,168,76,.4)",
              background: "rgba(0,0,0,.58)",
            }}
          >
            <Metric
              icon="🪙"
              label="Income Logged"
              value={money(breakdown.income)}
              color="#4ade80"
            />
            <Metric icon="📜" label="Bills" value={money(breakdown.bills)} />
            <Metric
              icon="⚖️"
              label="Debt Minimums"
              value={money(breakdown.debtMinimums)}
            />
            <Metric
              icon="🔥"
              label="Remaining Need"
              value={money(breakdown.remainingNeed)}
              color={breakdown.remainingNeed > 0 ? "#f87171" : "#4ade80"}
            />
          </div>

          {/* Tight money / be ready */}
          <div
            className="mb-6 rounded-2xl p-5"
            style={{
              border: tightMoney
                ? "1px solid rgba(248,113,113,.45)"
                : "1px solid rgba(201,168,76,.35)",
              background: tightMoney
                ? "rgba(127,29,29,.15)"
                : "rgba(0,0,0,.55)",
            }}
          >
            <h2 className="mb-1 font-cinzel text-lg font-bold text-[#c9a84c]">
              Be ready — next 14 days
            </h2>
            <p className="mb-3 text-sm text-[#d6c09a]">
              Coming due (unpaid):{" "}
              <strong className="text-[#f5e6c8]">
                {money(nextTwoWeeksTotal)}
              </strong>
              {hourlyRate != null && nextTwoWeeksTotal > 0 && (
                <>
                  {" "}
                  · about{" "}
                  {hoursToEarn(nextTwoWeeksTotal, hourlyRate) ?? "?"} work-hours
                </>
              )}
              {tightMoney && (
                <span className="block mt-1 text-[#fca5a5]">
                  Money looks tight vs your usual weekly take-home. Pay housing,
                  utilities, and overdue items first.
                </span>
              )}
            </p>

            {nextTwoWeeks.length === 0 ? (
              <p className="text-sm text-[#9a7d5a]">
                Nothing urgent in the next two weeks — or due dates still need
                posting on bills/debts.
              </p>
            ) : (
              <ul className="space-y-2">
                {nextTwoWeeks.slice(0, 12).map((u) => (
                  <li
                    key={`${u.type}-${u.id}`}
                    className="flex items-start justify-between gap-3 rounded-xl px-3 py-3"
                    style={{ background: "rgba(255,255,255,.04)" }}
                  >
                    <div className="min-w-0">
                      <p className="font-bold">
                        {u.type === "bill" ? "📋" : "💳"} {u.name}
                      </p>
                      <p className="text-xs text-[#b99b60]">
                        {u.days === null
                          ? "No due date"
                          : u.days < 0
                            ? `Overdue ${Math.abs(u.days)}d`
                            : u.days === 0
                              ? "Due today"
                              : `Due in ${u.days}d`}
                        {u.reasons[0] ? ` · ${u.reasons[0]}` : ""}
                        {u.hoursCost != null
                          ? ` · ~${u.hoursCost} hrs work`
                          : ""}
                      </p>
                    </div>
                    <span className="shrink-0 font-bold text-[#f5e6c8]">
                      {money(u.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            <p className="mt-3 text-xs italic text-[#9a7d5a]">
              When a bill or debt amount changes, this list and your monthly need
              update automatically from the ledger.
            </p>
          </div>

          <div
            className="mb-6 rounded-2xl p-5"
            style={{
              border: "1px solid rgba(201,168,76,.35)",
              background: "rgba(0,0,0,.55)",
            }}
          >
            <h2 className="mb-4 font-cinzel text-lg font-bold text-[#c9a84c]">
              Six-Month Trend
            </h2>

            <div className="space-y-3">
              {trend.map((m) => {
                const max = Math.max(
                  ...trend.map((t) => Math.max(t.income, t.spend)),
                  1
                );
                const incomePct = Math.min((m.income / max) * 100, 100);
                const spendPct = Math.min((m.spend / max) * 100, 100);

                return (
                  <div key={m.month}>
                    <div className="mb-1 flex justify-between text-xs text-[#d6c09a]">
                      <span className="font-cinzel">{m.label}</span>
                      <span>{money(m.net)} net</span>
                    </div>

                    <div className="space-y-1">
                      <div className="h-2 overflow-hidden rounded-full bg-[#1f1207]">
                        <div
                          className="h-full rounded-full bg-emerald-500"
                          style={{ width: `${incomePct}%` }}
                        />
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-[#1f1207]">
                        <div
                          className="h-full rounded-full bg-red-500"
                          style={{ width: `${spendPct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <p className="mt-3 text-xs italic text-[#9a7d5a]">
              Green = income. Red = spending. Ben uses past spending and your
              paycheck pattern to estimate need.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <button
              onClick={() => router.push("/income")}
              className="rounded-xl py-4 font-cinzel text-lg"
              style={{ background: "#166534", border: "1px solid #4ade80" }}
            >
              + Add Income
            </button>

            <button
              onClick={() => setShowBenNotice(true)}
              className="rounded-xl py-4 font-cinzel text-lg"
              style={{ border: "1px solid rgba(201,168,76,.35)" }}
            >
              🔭 How Ben Calculated
            </button>

            <button
              onClick={() => router.push("/payments")}
              className="rounded-xl py-4 font-cinzel text-lg"
              style={{ border: "1px solid rgba(201,168,76,.35)" }}
            >
              🪙 Payment Hall
            </button>
          </div>

          <p className="mt-6 text-center italic text-[#c9a84c]">
            “By failing to prepare, you are preparing to fail.” — Benjamin
            Franklin
          </p>
        </div>
      </section>

      {showBenNotice && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/75 px-4">
          <div
            className="max-w-md rounded-3xl p-5"
            style={{
              background: "#fff7df",
              border: "2px solid #c9a84c",
              color: "#1a0f0a",
            }}
          >
            <p className="font-cinzel text-xs uppercase tracking-[0.25em] text-[#8a3a12]">
              Ben&apos;s Forecast
            </p>

            <p className="mt-3 text-lg font-bold leading-snug">
              {forecast.ben.text}
            </p>

            <div className="mt-4 space-y-2 text-sm">
              <p>
                <b>Hourly / weekly</b> come from your logged take-home pays.
                Hours in the note (from ADP scan) sharpen the hourly rate.
              </p>
              <p>
                <b>Cushion</b> = approximate monthly earnings minus fixed bills
                + debt minimums. Negative means the fixed load is heavier than
                usual take-home.
              </p>
              <p>
                <b>Next 14 days</b> ranks unpaid bills and debts so you know
                what to protect first when money is tight.
              </p>
              <p>
                <b>Monthly need</b> still includes historical spending so daily
                living is not ignored.
              </p>
            </div>

            <button
              onClick={() => setShowBenNotice(false)}
              className="mt-5 w-full rounded-xl py-3 font-bold"
              style={{ background: "#1a0f0a", color: "#f5e6c8" }}
            >
              Close
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
