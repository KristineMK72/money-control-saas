"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { clampMoney, money } from "@/lib/money/math";
import { todayLocalISO } from "@/lib/money/dates";
import {
  normalizeFrequency,
  expandObligationDates,
  detectIncomeCadence,
  expandProjectedIncome,
  type PayFrequency,
} from "@/lib/money/recurring";
import BenBubble from "@/components/BenBubble";
import { BenEngine } from "@/lib/ben/engine";

type BillRow = {
  id: string;
  name: string;
  target: number | string | null;
  monthly_target: number | string | null;
  due_date: string | null;
  due?: string | null;
  due_day: number | string | null;
  is_monthly: boolean | null;
};

type DebtRow = {
  id: string;
  name: string;
  min_payment: number | string | null;
  monthly_min_payment: number | string | null;
  due_date: string | null;
  due_day: number | string | null;
  is_monthly: boolean | null;
  note?: string | null;
};

type IncomeRow = {
  id: string;
  amount: number | string | null;
  date_iso: string | null;
  source_name?: string | null;
};

type PaymentRow = {
  id: string;
  amount: number | string | null;
  bill_id: string | null;
  debt_id: string | null;
  date_iso: string | null;
};

type Obligation = {
  key: string;
  sourceId: string;
  name: string;
  amount: number;
  dueIso: string;
  type: "bill" | "debt";
  frequency: PayFrequency;
  daysUntil: number;
};

type PaydayBucket = {
  paydayIso: string;
  label: string;
  incomeExpected: number;
  isProjected: boolean;
  items: Obligation[];
  totalDue: number;
  leftover: number;
};

function billAmount(b: BillRow) {
  return clampMoney(b.monthly_target ?? b.target);
}
function debtMin(d: DebtRow) {
  return clampMoney(d.monthly_min_payment ?? d.min_payment);
}
function debtFrequency(debt: DebtRow): PayFrequency {
  const note = String(debt.note || "").toLowerCase();
  if (note.includes("freq:weekly")) return "weekly";
  if (note.includes("freq:biweekly")) return "biweekly";
  if (note.includes("freq:once")) return "once";
  if (note.includes("freq:monthly")) return "monthly";
  return normalizeFrequency(null, debt.is_monthly);
}

function addDaysISO(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function formatShort(iso: string) {
  const d = new Date(`${iso}T12:00:00`);
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function daysBetween(fromIso: string, toIso: string) {
  const a = new Date(`${fromIso}T12:00:00`).getTime();
  const b = new Date(`${toIso}T12:00:00`).getTime();
  return Math.round((b - a) / 86400000);
}

function Metric({
  label,
  value,
  helper,
  good,
  warn,
}: {
  label: string;
  value: string;
  helper?: string;
  good?: boolean;
  warn?: boolean;
}) {
  const color = good ? "#4ade80" : warn ? "#f87171" : "#c9a84c";
  return (
    <div
      className="rounded-xl p-3 text-center"
      style={{
        background: "rgba(107,68,35,0.14)",
        border: "1px solid rgba(107,68,35,0.35)",
      }}
    >
      <p
        className="text-[10px] uppercase tracking-widest font-cinzel"
        style={{ color: "#7a5d3a" }}
      >
        {label}
      </p>
      <p className="font-cinzel text-lg font-bold mt-0.5" style={{ color }}>
        {value}
      </p>
      {helper && (
        <p className="text-[11px] mt-0.5" style={{ color: "#9a7d5a" }}>
          {helper}
        </p>
      )}
    </div>
  );
}

export default function ForecastPage() {
  const router = useRouter();
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const [bills, setBills] = useState<BillRow[]>([]);
  const [debts, setDebts] = useState<DebtRow[]>([]);
  const [income, setIncome] = useState<IncomeRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  useEffect(() => {
    async function load() {
      setLoading(true);
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();
      if (error || !user) {
        setMessage(error?.message || "Sign in to view the forecast.");
        setLoading(false);
        return;
      }
      const uid = user.id;
      const [b, d, i, p] = await Promise.all([
        supabase.from("bills").select("*").eq("user_id", uid),
        supabase.from("debts").select("*").eq("user_id", uid),
        supabase
          .from("income_entries")
          .select("id, amount, date_iso, source_name")
          .eq("user_id", uid),
        supabase
          .from("payments")
          .select("id, amount, bill_id, debt_id, date_iso")
          .eq("user_id", uid),
      ]);
      setBills((b.data || []) as BillRow[]);
      setDebts((d.data || []) as DebtRow[]);
      setIncome((i.data || []) as IncomeRow[]);
      setPayments((p.data || []) as PaymentRow[]);
      setLoading(false);
    }
    void load();
  }, [supabase]);

  const today = todayLocalISO();
  const weekEnd = addDaysISO(today, 7);

  const plan = useMemo(() => {
    const rangeStart = new Date(`${today}T00:00:00`);
    const rangeEnd = new Date(rangeStart);
    rangeEnd.setDate(rangeEnd.getDate() + 45);
    rangeEnd.setHours(23, 59, 59, 999);

    const obligations: Obligation[] = [];

    for (const bill of bills) {
      const freq = normalizeFrequency(bill.due, bill.is_monthly);
      const amt = billAmount(bill);
      if (amt <= 0) continue;
      const dates = expandObligationDates({
        frequency: freq,
        dueDate: bill.due_date,
        dueDay: bill.due_day,
        rangeStart,
        rangeEnd,
      });
      for (const dueIso of dates) {
        const paid = payments
          .filter(
            (p) =>
              p.bill_id === bill.id &&
              String(p.date_iso || "").slice(0, 10) >=
                dueIso.slice(0, 7) + "-01"
          )
          .reduce((s, p) => s + clampMoney(p.amount), 0);
        const remaining = Math.max(
          0,
          amt - (dueIso.slice(0, 7) === today.slice(0, 7) ? paid : 0)
        );
        if (remaining <= 0) continue;
        obligations.push({
          key: `bill-${bill.id}-${dueIso}`,
          sourceId: bill.id,
          name: bill.name,
          amount: remaining,
          dueIso,
          type: "bill",
          frequency: freq,
          daysUntil: daysBetween(today, dueIso),
        });
      }
    }

    for (const debt of debts) {
      const freq = debtFrequency(debt);
      const amt = debtMin(debt);
      if (amt <= 0) continue;
      const dates = expandObligationDates({
        frequency: freq,
        dueDate: debt.due_date,
        dueDay: debt.due_day,
        rangeStart,
        rangeEnd,
      });
      for (const dueIso of dates) {
        const paid = payments
          .filter(
            (p) =>
              p.debt_id === debt.id &&
              String(p.date_iso || "").slice(0, 10) >=
                dueIso.slice(0, 7) + "-01"
          )
          .reduce((s, p) => s + clampMoney(p.amount), 0);
        const remaining = Math.max(
          0,
          amt - (dueIso.slice(0, 7) === today.slice(0, 7) ? paid : 0)
        );
        if (remaining <= 0) continue;
        obligations.push({
          key: `debt-${debt.id}-${dueIso}`,
          sourceId: debt.id,
          name: debt.name,
          amount: remaining,
          dueIso,
          type: "debt",
          frequency: freq,
          daysUntil: daysBetween(today, dueIso),
        });
      }
    }

    type PayMark = { iso: string; amount: number; projected: boolean };
    const marks: PayMark[] = [];

    for (const row of income) {
      const iso = String(row.date_iso || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
      if (iso < today) continue;
      const amt = clampMoney(row.amount);
      if (amt <= 0) continue;
      marks.push({ iso, amount: amt, projected: false });
    }

    const cadence = detectIncomeCadence(income);
    if (cadence.sampleCount > 0 && cadence.perPayAmount > 0) {
      const projected = expandProjectedIncome(cadence, rangeStart, rangeEnd);
      for (const p of projected) {
        if (p.date < today) continue;
        if (marks.some((m) => m.iso === p.date)) continue;
        marks.push({ iso: p.date, amount: p.amount, projected: true });
      }
    }

    if (marks.length === 0) {
      for (let w = 0; w < 6; w++) {
        marks.push({
          iso: addDaysISO(today, w * 7),
          amount: cadence.weeklyEquivalent || 0,
          projected: true,
        });
      }
    }

    marks.sort((a, b) => a.iso.localeCompare(b.iso));
    const last = marks[marks.length - 1];
    const endBoundary = addDaysISO(last.iso, 14);

    const buckets: PaydayBucket[] = [];
    for (let i = 0; i < marks.length; i++) {
      const p = marks[i];
      const nextIso = i + 1 < marks.length ? marks[i + 1].iso : endBoundary;
      const items = obligations
        .filter((o) => o.dueIso >= p.iso && o.dueIso < nextIso)
        .sort(
          (a, b) =>
            a.dueIso.localeCompare(b.dueIso) || a.name.localeCompare(b.name)
        );

      if (i === 0) {
        const overdue = obligations.filter(
          (o) => o.dueIso < p.iso && o.dueIso >= addDaysISO(today, -60)
        );
        for (const o of overdue) {
          if (!items.some((x) => x.key === o.key)) items.unshift(o);
        }
        items.sort((a, b) => a.dueIso.localeCompare(b.dueIso));
      }

      const totalDue = items.reduce((s, o) => s + o.amount, 0);
      buckets.push({
        paydayIso: p.iso,
        label: formatShort(p.iso),
        incomeExpected: p.amount,
        isProjected: p.projected,
        items,
        totalDue,
        leftover: p.amount - totalDue,
      });
    }

    return {
      buckets: buckets
        .filter((b) => b.paydayIso >= today || b.items.length > 0)
        .slice(0, 6),
      obligations,
      cadence,
    };
  }, [bills, debts, income, payments, today]);

  const thisWeek = useMemo(() => {
    const items = plan.obligations
      .filter((o) => o.dueIso <= weekEnd)
      .sort((a, b) => a.dueIso.localeCompare(b.dueIso));
    const due = items.reduce((s, o) => s + o.amount, 0);
    const nextPay = plan.buckets.find((b) => b.paydayIso >= today);
    const nextPayAmt = nextPay?.incomeExpected || 0;
    const canCover = nextPayAmt <= 0 ? null : nextPayAmt >= due;
    return { items, due, nextPay, nextPayAmt, canCover };
  }, [plan, today, weekEnd]);

  const totals = useMemo(() => {
    const due = plan.buckets.reduce((s, b) => s + b.totalDue, 0);
    const incomeExpected = plan.buckets.reduce(
      (s, b) => s + b.incomeExpected,
      0
    );
    return { due, incomeExpected, gap: Math.max(0, due - incomeExpected) };
  }, [plan]);

  const ben = BenEngine.getForecastMessage({
    name: null,
    timeframeLabel: "the next several paydays",
    totalNeeded: totals.due,
    incomeSoFar: totals.incomeExpected,
    incomeGap: totals.gap,
    dailyIncomeNeeded: Math.max(1, Math.ceil(totals.gap / 14)),
  });

  function payHref(item: Obligation) {
    return `/payments?type=${item.type}&id=${encodeURIComponent(item.sourceId)}`;
  }

  if (loading) {
    return (
      <div
        className="min-h-screen flex items-center justify-center"
        style={{ background: "#1a0f0a" }}
      >
        <p className="font-cinzel" style={{ color: "#c9a84c" }}>
          Charting the paydays…
        </p>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen pb-28"
      style={{
        background: "rgba(10,5,2,0.95)",
        fontFamily: "EB Garamond, serif",
      }}
    >
      <div className="mx-auto max-w-2xl px-4 py-6 space-y-5">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => router.push("/world")}
            className="rounded-full px-4 py-2 text-sm"
            style={{ border: "1px solid rgba(201,168,76,0.4)", color: "#c9a84c" }}
          >
            ← Back to Town
          </button>
          <button
            type="button"
            onClick={() => router.push("/calendar")}
            className="rounded-full px-4 py-2 text-sm"
            style={{ border: "1px solid rgba(201,168,76,0.4)", color: "#c9a84c" }}
          >
            Calendar
          </button>
          <button
            type="button"
            onClick={() => router.push("/payments")}
            className="rounded-full px-4 py-2 text-sm"
            style={{ border: "1px solid rgba(201,168,76,0.4)", color: "#c9a84c" }}
          >
            Payment Hall
          </button>
        </div>

        <div>
          <p
            className="font-cinzel text-xs uppercase tracking-[0.22em]"
            style={{ color: "#5a4030" }}
          >
            Almanack of Paydays
          </p>
          <h1
            className="font-cinzel text-3xl font-bold mt-0.5"
            style={{ color: "#c9a84c" }}
          >
            Pay by Payday
          </h1>
          <p className="mt-1 text-sm italic" style={{ color: "#9a7d5a" }}>
            What you need this week, and what to pay from each paycheck.
          </p>
        </div>

        {message && (
          <p
            className="text-sm rounded-lg p-3"
            style={{ background: "rgba(248,113,113,0.1)", color: "#f87171" }}
          >
            {message}
          </p>
        )}

        <div
          className="rounded-2xl p-4 space-y-3"
          style={{
            background:
              thisWeek.canCover === false
                ? "rgba(248,113,113,0.08)"
                : "rgba(74,222,128,0.06)",
            border: `1px solid ${
              thisWeek.canCover === false
                ? "rgba(248,113,113,0.35)"
                : "rgba(74,222,128,0.3)"
            }`,
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-cinzel text-lg font-bold" style={{ color: "#c9a84c" }}>
              This week
            </h2>
            {thisWeek.canCover != null && (
              <span
                className="text-xs font-bold uppercase tracking-wide rounded-full px-3 py-1"
                style={{
                  background:
                    thisWeek.canCover
                      ? "rgba(74,222,128,0.2)"
                      : "rgba(248,113,113,0.2)",
                  color: thisWeek.canCover ? "#4ade80" : "#f87171",
                }}
              >
                {thisWeek.canCover ? "Covered by next pay" : "Tight — prioritize"}
              </span>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2">
            <Metric
              label="Due in 7 days"
              value={money(thisWeek.due)}
              helper={`${thisWeek.items.length} item(s)`}
              warn={thisWeek.due > 0}
            />
            <Metric
              label="Next pay"
              value={
                thisWeek.nextPay
                  ? money(thisWeek.nextPayAmt)
                  : "—"
              }
              helper={
                thisWeek.nextPay
                  ? formatShort(thisWeek.nextPay.paydayIso)
                  : "Log income"
              }
              good={thisWeek.nextPayAmt > 0}
            />
            <Metric
              label="Typical /wk"
              value={
                plan.cadence.weeklyEquivalent > 0
                  ? money(plan.cadence.weeklyEquivalent)
                  : "—"
              }
              helper={plan.cadence.frequency || "unknown"}
              good={plan.cadence.weeklyEquivalent > 0}
            />
          </div>

          {thisWeek.items.length > 0 && (
            <div className="space-y-2 pt-1">
              {thisWeek.items.slice(0, 6).map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-2 rounded-xl px-3 py-2"
                  style={{ background: "rgba(0,0,0,0.35)" }}
                >
                  <div className="min-w-0">
                    <p className="font-medium truncate" style={{ color: "#e8d5b7" }}>
                      {item.daysUntil < 0 ? "⚠ " : ""}
                      {item.name}
                    </p>
                    <p className="text-[11px]" style={{ color: "#9a7d5a" }}>
                      {item.daysUntil < 0
                        ? `Overdue ${Math.abs(item.daysUntil)}d`
                        : item.daysUntil === 0
                          ? "Due today"
                          : `Due in ${item.daysUntil}d`}{" "}
                      · {formatShort(item.dueIso)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-bold" style={{ color: "#f87171" }}>
                      {money(item.amount)}
                    </span>
                    <button
                      type="button"
                      onClick={() => router.push(payHref(item))}
                      className="rounded-lg px-3 py-1.5 text-xs font-cinzel font-bold"
                      style={{ background: "#c9a84c", color: "#1a0f0a" }}
                    >
                      Pay
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {thisWeek.items.length === 0 && (
            <p className="text-sm italic" style={{ color: "#9a7d5a" }}>
              Nothing due in the next 7 days. Use the extra room for debt or savings.
            </p>
          )}
        </div>

        <BenBubble message={ben.text} mood={ben.mood} />

        <div className="grid grid-cols-2 gap-3">
          <Metric
            label="To pay (next paydays)"
            value={money(totals.due)}
            warn={totals.due > 0}
          />
          <Metric
            label="Expected pay"
            value={money(totals.incomeExpected)}
            good
          />
        </div>

        {plan.buckets.length === 0 && (
          <p className="text-sm italic text-center" style={{ color: "#9a7d5a" }}>
            Add income so Ben can detect your payday rhythm. Bills will group under
            each check.
          </p>
        )}

        <div className="space-y-4">
          {plan.buckets.map((bucket, idx) => (
            <div
              key={bucket.paydayIso}
              className="rounded-2xl p-4"
              style={{
                background: "rgba(12,6,3,0.92)",
                border: "1px solid rgba(201,168,76,0.35)",
              }}
            >
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <p
                    className="font-cinzel text-lg font-bold"
                    style={{ color: "#c9a84c" }}
                  >
                    Payday {idx + 1} · {bucket.label}
                  </p>
                  <p className="text-xs" style={{ color: "#9a7d5a" }}>
                    {bucket.isProjected ? "Projected paycheck" : "Logged paycheck"}
                    {bucket.incomeExpected > 0
                      ? ` · ${money(bucket.incomeExpected)}`
                      : " · amount unknown"}
                  </p>
                </div>
                <div className="text-right">
                  <p
                    className="text-[10px] uppercase tracking-wide"
                    style={{ color: "#7a5d3a" }}
                  >
                    Pay from this check
                  </p>
                  <p
                    className="font-cinzel text-xl font-bold"
                    style={{ color: "#f87171" }}
                  >
                    {money(bucket.totalDue)}
                  </p>
                  {bucket.incomeExpected > 0 && (
                    <p
                      className="text-xs"
                      style={{
                        color: bucket.leftover >= 0 ? "#4ade80" : "#f87171",
                      }}
                    >
                      {bucket.leftover >= 0 ? "Left ~" : "Short ~"}
                      {money(Math.abs(bucket.leftover))}
                    </p>
                  )}
                </div>
              </div>

              {bucket.items.length === 0 ? (
                <p className="text-sm italic" style={{ color: "#9a7d5a" }}>
                  No bills due before the next payday — breathe.
                </p>
              ) : (
                <div className="space-y-2">
                  {bucket.items.map((item) => (
                    <div
                      key={item.key}
                      className="flex items-center justify-between gap-2 text-sm rounded-lg px-3 py-2"
                      style={{ background: "rgba(107,68,35,0.15)" }}
                    >
                      <div className="min-w-0">
                        <p style={{ color: "#e8d5b7" }}>{item.name}</p>
                        <p className="text-[11px]" style={{ color: "#9a7d5a" }}>
                          Due {formatShort(item.dueIso)} · {item.type} ·{" "}
                          {item.frequency}
                          {item.daysUntil < 0
                            ? ` · overdue ${Math.abs(item.daysUntil)}d`
                            : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <p className="font-bold" style={{ color: "#f87171" }}>
                          {money(item.amount)}
                        </p>
                        <button
                          type="button"
                          onClick={() => router.push(payHref(item))}
                          className="rounded-lg px-2.5 py-1 text-[11px] font-cinzel font-bold"
                          style={{
                            border: "1px solid rgba(201,168,76,0.5)",
                            color: "#c9a84c",
                          }}
                        >
                          Pay
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>

        <p className="text-xs text-center italic" style={{ color: "#5a4030" }}>
          Tap Pay to open Payment Hall with that bill selected. Recording a payment
          advances the next due date so it leaves the overdue list.
        </p>
      </div>
    </div>
  );
}
