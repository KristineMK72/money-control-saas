"use client";

import { useEffect, useMemo, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import BenBubble from "@/components/BenBubble";
import { BenEngine } from "@/lib/ben/engine";
import { clampMoney, money } from "@/lib/money/math";
import { currentMonthStartISO } from "@/lib/money/dates";
import {
  normalizeFrequency,
  expandObligationDates,
  detectIncomeCadence,
  expandProjectedIncome,
  monthlyMultiplier,
  type PayFrequency,
} from "@/lib/money/recurring";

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
  balance: number | string | null;
  min_payment: number | string | null;
  monthly_min_payment: number | string | null;
  due_date: string | null;
  due_day: number | string | null;
  is_monthly: boolean | null;
  note?: string | null;
};

type PaymentRow = {
  id: string;
  amount: number | string | null;
  bill_id: string | null;
  debt_id: string | null;
  date_iso: string | null;
  created_at?: string | null;
};

type IncomeRow = {
  id: string;
  amount: number | string | null;
  date_iso: string | null;
  source_name?: string | null;
};

type CalendarItem = {
  id: string;
  sourceId: string;
  name: string;
  amount: number;
  originalAmount: number;
  paidThisMonth: number;
  date: Date;
  type: "bill" | "debt" | "income";
  frequency: PayFrequency | "projected";
  isPaidThisMonth: boolean;
  isProjected?: boolean;
};

type WeekSummary = {
  weekNumber: number;
  label: string;
  start: Date;
  end: Date;
  totalDue: number;
  totalIncome: number;
  items: CalendarItem[];
};

function iso(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function sameOrBefore(a: Date, b: Date) {
  return a.getTime() <= b.getTime();
}
function sameOrAfter(a: Date, b: Date) {
  return a.getTime() >= b.getTime();
}
function startOfToday() {
  const t = new Date();
  return new Date(t.getFullYear(), t.getMonth(), t.getDate());
}
function billAmount(bill: BillRow) {
  return clampMoney(bill.monthly_target ?? bill.target);
}
function debtMinimum(debt: DebtRow) {
  return clampMoney(debt.monthly_min_payment ?? debt.min_payment);
}

function debtFrequency(debt: DebtRow): PayFrequency {
  const note = String(debt.note || "").toLowerCase();
  if (note.includes("freq:weekly") || note.includes("frequency:weekly"))
    return "weekly";
  if (note.includes("freq:biweekly") || note.includes("frequency:biweekly"))
    return "biweekly";
  if (note.includes("freq:once")) return "once";
  return normalizeFrequency(null, debt.is_monthly);
}

const CARD: React.CSSProperties = {
  background: "rgba(15,8,4,0.88)",
  border: "1px solid rgba(107,68,35,0.5)",
  backdropFilter: "blur(4px)",
  borderRadius: "0.75rem",
  padding: "1.25rem",
};

function Section({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <div style={CARD}>
      <div
        className="mb-4 pb-3"
        style={{ borderBottom: "1px solid rgba(107,68,35,0.3)" }}
      >
        <h2 className="font-cinzel text-lg font-bold" style={{ color: "#c9a84c" }}>
          {title}
        </h2>
        {subtitle && (
          <p className="text-sm mt-0.5 italic" style={{ color: "#9a7d5a" }}>
            {subtitle}
          </p>
        )}
      </div>
      {children}
    </div>
  );
}

function MetricTile({
  label,
  value,
  helper,
  accent = false,
  good = false,
}: {
  label: string;
  value: string;
  helper?: string;
  accent?: boolean;
  good?: boolean;
}) {
  return (
    <div
      className="rounded-xl p-4 text-center"
      style={{
        background: "rgba(107,68,35,0.15)",
        border: "1px solid rgba(107,68,35,0.3)",
      }}
    >
      <p
        className="text-[10px] uppercase tracking-widest font-cinzel mb-1"
        style={{ color: "#9a7d5a" }}
      >
        {label}
      </p>
      <p
        className="text-xl font-bold font-cinzel"
        style={{ color: good ? "#4ade80" : accent ? "#f87171" : "#c9a84c" }}
      >
        {value}
      </p>
      {helper && (
        <p className="text-[11px] mt-1 italic" style={{ color: "#6b4423" }}>
          {helper}
        </p>
      )}
    </div>
  );
}

function NavBtn({
  onClick,
  children,
}: {
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className="rounded-lg px-4 py-2 text-xs font-cinzel font-bold uppercase tracking-wide transition"
      style={{
        background: "rgba(107,68,35,0.3)",
        border: "1px solid rgba(201,168,76,0.4)",
        color: "#c9a84c",
      }}
    >
      {children}
    </button>
  );
}

export default function CalendarPage() {
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);

  const [bills, setBills] = useState<BillRow[]>([]);
  const [debts, setDebts] = useState<DebtRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [income, setIncome] = useState<IncomeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  const [viewDate, setViewDate] = useState(() => {
    const today = new Date();
    return new Date(today.getFullYear(), today.getMonth(), 1);
  });

  const [expandedWeeks, setExpandedWeeks] = useState<Record<number, boolean>>(
    {}
  );

  const now = new Date();
  const viewYear = viewDate.getFullYear();
  const viewMonth = viewDate.getMonth();

  useEffect(() => {
    async function loadData() {
      setLoading(true);
      setMessage("");
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();
      if (error) {
        setMessage(error.message);
        setLoading(false);
        return;
      }
      if (!user) {
        setMessage("Sign in to build your weekly money map.");
        setLoading(false);
        return;
      }

      const rangeStart = new Date(viewYear, viewMonth - 1, 1);
      const rangeEnd = new Date(viewYear, viewMonth + 2, 0);
      const fromIso = iso(rangeStart);
      const toIso = iso(rangeEnd);

      const [billsRes, debtsRes, paymentsRes, incomeRes, incomeHist] =
        await Promise.all([
          supabase.from("bills").select("*").eq("user_id", user.id),
          supabase.from("debts").select("*").eq("user_id", user.id),
          supabase
            .from("payments")
            .select("id, amount, bill_id, debt_id, date_iso, created_at")
            .eq("user_id", user.id),
          supabase
            .from("income_entries")
            .select("id, amount, date_iso, source_name")
            .eq("user_id", user.id)
            .gte("date_iso", fromIso)
            .lte("date_iso", toIso),
          supabase
            .from("income_entries")
            .select("id, amount, date_iso, source_name")
            .eq("user_id", user.id)
            .order("date_iso", { ascending: false })
            .limit(40),
        ]);

      if (billsRes.error) setMessage(billsRes.error.message);
      if (debtsRes.error) setMessage(debtsRes.error.message);

      setBills((billsRes.data || []) as BillRow[]);
      setDebts((debtsRes.data || []) as DebtRow[]);
      setPayments((paymentsRes.data || []) as PaymentRow[]);
      const hist = (incomeHist.data || []) as IncomeRow[];
      const near = (incomeRes.data || []) as IncomeRow[];
      const byId = new Map<string, IncomeRow>();
      [...hist, ...near].forEach((r) => byId.set(r.id, r));
      setIncome([...byId.values()]);
      setLoading(false);
    }
    void loadData();
  }, [supabase, viewMonth, viewYear]);

  const paidThisMonth = useMemo(() => {
    const monthStart = currentMonthStartISO();
    const byBill: Record<string, number> = {};
    const byDebt: Record<string, number> = {};
    payments.forEach((p) => {
      const date = (p.date_iso || p.created_at || "").slice(0, 10);
      if (!date || date < monthStart) return;
      const amt = clampMoney(p.amount);
      if (p.bill_id) byBill[p.bill_id] = (byBill[p.bill_id] || 0) + amt;
      if (p.debt_id) byDebt[p.debt_id] = (byDebt[p.debt_id] || 0) + amt;
    });
    return { byBill, byDebt };
  }, [payments]);

  const monthRange = useMemo(() => {
    const start = new Date(viewYear, viewMonth, 1, 0, 0, 0, 0);
    const end = new Date(viewYear, viewMonth + 1, 0, 23, 59, 59, 999);
    return { start, end };
  }, [viewYear, viewMonth]);

  const incomeCadence = useMemo(() => detectIncomeCadence(income), [income]);

  const items = useMemo(() => {
    const { start, end } = monthRange;
    const out: CalendarItem[] = [];

    for (const bill of bills) {
      const freq = normalizeFrequency(bill.due, bill.is_monthly);
      const orig = billAmount(bill);
      if (orig <= 0) continue;
      let dates2 = expandObligationDates({
        frequency: freq,
        dueDate: bill.due_date,
        dueDay: bill.due_day,
        rangeStart: start,
        rangeEnd: end,
      });
      // Fallback: some rows stored frequency string in due
      if (dates2.length === 0 && bill.due_date) {
        dates2 = expandObligationDates({
          frequency: freq,
          dueDate: bill.due_date,
          dueDay: bill.due_day,
          rangeStart: start,
          rangeEnd: end,
        });
      }

      const paid = paidThisMonth.byBill[bill.id] || 0;
      let remainingPaid = paid;

      dates2.forEach((dateIso) => {
        const date = new Date(`${dateIso}T12:00:00`);
        const apply = Math.min(remainingPaid, orig);
        remainingPaid = Math.max(0, remainingPaid - apply);
        const amountLeft = Math.max(0, orig - apply);
        out.push({
          id: `bill-${bill.id}-${dateIso}`,
          sourceId: bill.id,
          name: bill.name,
          amount: amountLeft,
          originalAmount: orig,
          paidThisMonth: apply,
          date,
          type: "bill",
          frequency: freq,
          isPaidThisMonth: amountLeft <= 0 && orig > 0,
        });
      });
    }

    for (const debt of debts) {
      const freq = debtFrequency(debt);
      const orig = debtMinimum(debt);
      if (orig <= 0) continue;
      const dates2 = expandObligationDates({
        frequency: freq,
        dueDate: debt.due_date,
        dueDay: debt.due_day,
        rangeStart: start,
        rangeEnd: end,
      });
      const paid = paidThisMonth.byDebt[debt.id] || 0;
      let remainingPaid = paid;
      dates2.forEach((dateIso) => {
        const date = new Date(`${dateIso}T12:00:00`);
        const apply = Math.min(remainingPaid, orig);
        remainingPaid = Math.max(0, remainingPaid - apply);
        const amountLeft = Math.max(0, orig - apply);
        out.push({
          id: `debt-${debt.id}-${dateIso}`,
          sourceId: debt.id,
          name: debt.name,
          amount: amountLeft,
          originalAmount: orig,
          paidThisMonth: apply,
          date,
          type: "debt",
          frequency: freq,
          isPaidThisMonth: amountLeft <= 0 && orig > 0,
        });
      });
    }

    for (const row of income) {
      const dateIso = String(row.date_iso || "").slice(0, 10);
      if (!dateIso) continue;
      const date = new Date(`${dateIso}T12:00:00`);
      if (date < start || date > end) continue;
      const amt = clampMoney(row.amount);
      if (amt <= 0) continue;
      out.push({
        id: `income-${row.id}`,
        sourceId: row.id,
        name: row.source_name || "Income",
        amount: amt,
        originalAmount: amt,
        paidThisMonth: 0,
        date,
        type: "income",
        frequency: "projected",
        isPaidThisMonth: true,
        isProjected: false,
      });
    }

    const projected = expandProjectedIncome(incomeCadence, start, end);
    for (const p of projected) {
      const date = new Date(`${p.date}T12:00:00`);
      out.push({
        id: `proj-income-${p.date}`,
        sourceId: `proj-${p.date}`,
        name: `Expected pay (${incomeCadence.frequency})`,
        amount: clampMoney(p.amount),
        originalAmount: clampMoney(p.amount),
        paidThisMonth: 0,
        date,
        type: "income",
        frequency: "projected",
        isPaidThisMonth: false,
        isProjected: true,
      });
    }

    return out.sort((a, b) => a.date.getTime() - b.date.getTime());
  }, [bills, debts, income, paidThisMonth, monthRange, incomeCadence]);

  const obligationItems = useMemo(
    () => items.filter((i) => i.type === "bill" || i.type === "debt"),
    [items]
  );
  const unpaidItems = useMemo(
    () => obligationItems.filter((i) => !i.isPaidThisMonth && i.amount > 0),
    [obligationItems]
  );
  const incomeItems = useMemo(
    () => items.filter((i) => i.type === "income"),
    [items]
  );

  const next7Items = useMemo(() => {
    const start = startOfToday();
    const end = new Date(start);
    end.setDate(start.getDate() + 7);
    return unpaidItems.filter(
      (i) => sameOrAfter(i.date, start) && sameOrBefore(i.date, end)
    );
  }, [unpaidItems]);

  const next7Income = useMemo(() => {
    const start = startOfToday();
    const end = new Date(start);
    end.setDate(start.getDate() + 7);
    return incomeItems.filter(
      (i) => sameOrAfter(i.date, start) && sameOrBefore(i.date, end)
    );
  }, [incomeItems]);

  const next7Total = next7Items.reduce((s, i) => s + i.amount, 0);
  const next7IncomeTotal = next7Income.reduce((s, i) => s + i.amount, 0);

  const calendarCells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1);
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const startOffset = firstDay.getDay();
    return Array.from({ length: startOffset + daysInMonth }, (_, idx) => {
      const dayNumber = idx - startOffset + 1;
      if (dayNumber <= 0) return null;
      const date = new Date(viewYear, viewMonth, dayNumber);
      const dayItems = items.filter((i) => iso(i.date) === iso(date));
      const due = dayItems
        .filter((i) => i.type !== "income")
        .reduce((s, i) => s + (i.isPaidThisMonth ? 0 : i.amount), 0);
      const inc = dayItems
        .filter((i) => i.type === "income")
        .reduce((s, i) => s + i.amount, 0);
      return { dayNumber, date, items: dayItems, due, income: inc };
    });
  }, [items, viewMonth, viewYear]);

  const weekSummaries = useMemo<WeekSummary[]>(() => {
    const first = new Date(viewYear, viewMonth, 1);
    const last = new Date(viewYear, viewMonth + 1, 0);
    const weeks: WeekSummary[] = [];
    let start = new Date(first);
    let weekNumber = 1;
    while (sameOrBefore(start, last)) {
      const end = new Date(start);
      end.setDate(start.getDate() + 6);
      if (end > last) end.setTime(last.getTime());
      const weekItems = items.filter(
        (i) => sameOrAfter(i.date, start) && sameOrBefore(i.date, end)
      );
      const dueItems = weekItems.filter(
        (i) => i.type !== "income" && !i.isPaidThisMonth
      );
      const incItems = weekItems.filter((i) => i.type === "income");
      weeks.push({
        weekNumber,
        label: `Week ${weekNumber}`,
        start: new Date(start),
        end: new Date(end),
        totalDue: dueItems.reduce((s, i) => s + i.amount, 0),
        totalIncome: incItems.reduce((s, i) => s + i.amount, 0),
        items: weekItems,
      });
      start.setDate(start.getDate() + 7);
      weekNumber++;
    }
    return weeks;
  }, [items, viewMonth, viewYear]);

  const monthDueTotal = unpaidItems.reduce((s, i) => s + i.amount, 0);
  const monthIncomeTotal = incomeItems.reduce((s, i) => s + i.amount, 0);
  const monthNet = monthIncomeTotal - monthDueTotal;

  const monthlyEquivalentDue = useMemo(() => {
    let total = 0;
    for (const b of bills) {
      const freq = normalizeFrequency(b.due, b.is_monthly);
      total += billAmount(b) * monthlyMultiplier(freq);
    }
    for (const d of debts) {
      const freq = debtFrequency(d);
      total += debtMinimum(d) * monthlyMultiplier(freq);
    }
    return clampMoney(total);
  }, [bills, debts]);

  const heaviestWeek = [...weekSummaries].sort(
    (a, b) => b.totalDue - a.totalDue
  )[0];
  const monthLabel = viewDate.toLocaleString("en-US", {
    month: "long",
    year: "numeric",
  });
  const yearChoices = Array.from(
    { length: 7 },
    (_, i) => now.getFullYear() - 3 + i
  );

  const benInsight = BenEngine.getForecastMessage({
    name: null,
    timeframeLabel: monthLabel,
    totalNeeded: monthDueTotal,
    incomeSoFar: monthIncomeTotal,
    incomeGap: Math.max(0, monthDueTotal - monthIncomeTotal),
    dailyIncomeNeeded: Math.ceil(
      Math.max(0, monthDueTotal - monthIncomeTotal) / 30
    ),
  });

  function shiftMonth(delta: number) {
    setViewDate((c) => new Date(c.getFullYear(), c.getMonth() + delta, 1));
    setExpandedWeeks({});
  }
  function goToCurrentMonth() {
    const t = new Date();
    setViewDate(new Date(t.getFullYear(), t.getMonth(), 1));
    setExpandedWeeks({});
  }
  function changeMonth(month: number) {
    setViewDate((c) => new Date(c.getFullYear(), month, 1));
    setExpandedWeeks({});
  }
  function changeYear(year: number) {
    setViewDate((c) => new Date(year, c.getMonth(), 1));
    setExpandedWeeks({});
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-ben-postoffice bg-cover bg-center">
        <div style={{ ...CARD, padding: "2rem 3rem", textAlign: "center" }}>
          <p
            className="font-cinzel text-lg animate-pulse"
            style={{ color: "#c9a84c" }}
          >
            Consulting the almanac&hellip;
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen bg-ben-postoffice bg-cover bg-center bg-fixed"
      style={{ fontFamily: "EB Garamond, serif" }}
    >
      <div
        className="min-h-screen pb-28"
        style={{ background: "rgba(10,5,2,0.72)" }}
      >
        <div className="mx-auto max-w-5xl px-4 py-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 pt-2">
            <div>
              <p
                className="text-xs uppercase tracking-[0.2em] font-cinzel font-semibold"
                style={{ color: "#6b4423" }}
              >
                AskBen Calendar
              </p>
              <h1
                className="font-cinzel text-4xl font-bold mt-1"
                style={{ color: "#c9a84c" }}
              >
                The Money Map
              </h1>
              <p className="mt-1 text-sm italic" style={{ color: "#9a7d5a" }}>
                Biweekly bills, weekly pay, and what you need to be ready for.
              </p>
            </div>
            <div className="flex gap-2 shrink-0">
              <NavBtn onClick={() => shiftMonth(-1)}>← Prev</NavBtn>
              <NavBtn onClick={goToCurrentMonth}>This Month</NavBtn>
              <NavBtn onClick={() => shiftMonth(1)}>Next →</NavBtn>
            </div>
          </div>

          {message && (
            <div
              className="rounded-xl px-4 py-3 text-sm"
              style={{
                background: "rgba(201,168,76,0.08)",
                border: "1px solid rgba(201,168,76,0.3)",
                color: "#c9a84c",
              }}
            >
              ✦ {message}
            </div>
          )}

          <Section
            title="What to expect"
            subtitle={`${monthLabel} — income vs bills & debt minimums`}
          >
            <BenBubble message={benInsight.text} mood={benInsight.mood} />
            <div className="mt-4 grid gap-3 md:grid-cols-4">
              <MetricTile
                label="Expected income"
                value={money(monthIncomeTotal)}
                helper={
                  incomeCadence.frequency !== "unknown"
                    ? `Cadence: ${incomeCadence.frequency}`
                    : "Log more paychecks to project"
                }
                good
              />
              <MetricTile
                label="Need to pay"
                value={money(monthDueTotal)}
                helper={`~${money(monthlyEquivalentDue)}/mo equivalent`}
                accent={monthDueTotal > 0}
              />
              <MetricTile
                label="Month net"
                value={money(monthNet)}
                helper={
                  monthNet >= 0
                    ? "Surplus if all hits"
                    : "Short if nothing changes"
                }
                accent={monthNet < 0}
                good={monthNet >= 0}
              />
              <MetricTile
                label="Heaviest week due"
                value={heaviestWeek ? money(heaviestWeek.totalDue) : "$0.00"}
                helper={heaviestWeek?.label || "—"}
                accent={!!heaviestWeek?.totalDue}
              />
            </div>
            <p className="mt-3 text-xs italic" style={{ color: "#9a7d5a" }}>
              Biweekly items (Bridgeport, insurance, etc.) show every 14 days.
              Weekly income appears on projected pay days after your last logged
              paycheck.
            </p>
          </Section>

          <Section
            title="Next 7 Days"
            subtitle="Unpaid obligations and expected income coming soon"
          >
            <div className="grid gap-3 md:grid-cols-3 mb-4">
              <MetricTile
                label="Need to pay"
                value={money(next7Total)}
                helper={`${next7Items.length} unpaid item(s)`}
                accent={next7Total > 0}
              />
              <MetricTile
                label="Expected in"
                value={money(next7IncomeTotal)}
                helper={`${next7Income.length} pay day(s)`}
                good
              />
              <MetricTile
                label="7-day net"
                value={money(next7IncomeTotal - next7Total)}
                accent={next7IncomeTotal - next7Total < 0}
                good={next7IncomeTotal - next7Total >= 0}
              />
            </div>

            <div className="space-y-2">
              {[...next7Items, ...next7Income]
                .sort((a, b) => a.date.getTime() - b.date.getTime())
                .map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl p-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
                    style={{
                      background:
                        item.type === "income"
                          ? "rgba(74,222,128,0.08)"
                          : "rgba(248,113,113,0.07)",
                      border: `1px solid ${
                        item.type === "income"
                          ? "rgba(74,222,128,0.3)"
                          : "rgba(248,113,113,0.3)"
                      }`,
                    }}
                  >
                    <div>
                      <p
                        className="font-cinzel font-bold"
                        style={{ color: "#e8d5b7" }}
                      >
                        {item.type === "income"
                          ? "💰 "
                          : item.type === "bill"
                            ? "📋 "
                            : "💳 "}
                        {item.name}
                      </p>
                      <p className="text-xs mt-0.5" style={{ color: "#9a7d5a" }}>
                        {item.type}
                        {item.frequency && item.frequency !== "projected"
                          ? ` · ${item.frequency}`
                          : item.isProjected
                            ? " · projected"
                            : ""}{" "}
                        · {iso(item.date)}
                      </p>
                    </div>
                    <p
                      className="font-cinzel text-xl font-bold shrink-0"
                      style={{
                        color: item.type === "income" ? "#4ade80" : "#f87171",
                      }}
                    >
                      {item.type === "income" ? "+" : ""}
                      {money(item.amount)}
                    </p>
                  </div>
                ))}
              {next7Items.length === 0 && next7Income.length === 0 && (
                <div
                  className="rounded-xl px-4 py-5 text-center"
                  style={{
                    background: "rgba(74,138,66,0.1)",
                    border: "1px solid rgba(74,138,66,0.3)",
                  }}
                >
                  <p className="font-cinzel text-sm" style={{ color: "#4ade80" }}>
                    ✦ Nothing due and no projected pay in the next 7 days.
                  </p>
                </div>
              )}
            </div>
          </Section>

          <Section
            title="Monthly Money Map"
            subtitle="Bills, debts, and income by day"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <p
                className="font-cinzel text-xl font-bold"
                style={{ color: "#c9a84c" }}
              >
                {monthLabel}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={viewMonth}
                  onChange={(e) => changeMonth(Number(e.target.value))}
                  className="rounded-lg px-3 py-2 text-sm focus:outline-none"
                  style={{
                    background: "#f5e6c8",
                    color: "#2d1810",
                    border: "1px solid #c9a84c",
                    fontFamily: "Cinzel, serif",
                  }}
                >
                  {Array.from({ length: 12 }, (_, m) => (
                    <option key={m} value={m}>
                      {new Date(2000, m, 1).toLocaleString("en-US", {
                        month: "long",
                      })}
                    </option>
                  ))}
                </select>
                <select
                  value={viewYear}
                  onChange={(e) => changeYear(Number(e.target.value))}
                  className="rounded-lg px-3 py-2 text-sm focus:outline-none"
                  style={{
                    background: "#f5e6c8",
                    color: "#2d1810",
                    border: "1px solid #c9a84c",
                    fontFamily: "Cinzel, serif",
                  }}
                >
                  {yearChoices.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center mb-2">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                <div
                  key={d}
                  className="text-[10px] uppercase tracking-widest font-cinzel"
                  style={{ color: "#9a7d5a" }}
                >
                  {d}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {calendarCells.map((cell, idx) => {
                if (!cell) {
                  return (
                    <div
                      key={`empty-${idx}`}
                      className="min-h-[72px] rounded-lg"
                      style={{ background: "rgba(0,0,0,0.15)" }}
                    />
                  );
                }
                const hasDue = cell.due > 0;
                const hasInc = cell.income > 0;
                return (
                  <div
                    key={cell.dayNumber}
                    className="min-h-[72px] rounded-lg p-1.5 text-left"
                    style={{
                      background: hasDue
                        ? "rgba(248,113,113,0.12)"
                        : hasInc
                          ? "rgba(74,222,128,0.1)"
                          : "rgba(107,68,35,0.12)",
                      border: `1px solid ${
                        hasDue
                          ? "rgba(248,113,113,0.35)"
                          : hasInc
                            ? "rgba(74,222,128,0.3)"
                            : "rgba(107,68,35,0.25)"
                      }`,
                    }}
                  >
                    <p
                      className="text-[11px] font-cinzel font-bold"
                      style={{ color: "#c9a84c" }}
                    >
                      {cell.dayNumber}
                    </p>
                    {hasDue && (
                      <p
                        className="text-[10px] font-bold"
                        style={{ color: "#f87171" }}
                      >
                        −{money(cell.due)}
                      </p>
                    )}
                    {hasInc && (
                      <p
                        className="text-[10px] font-bold"
                        style={{ color: "#4ade80" }}
                      >
                        +{money(cell.income)}
                      </p>
                    )}
                    {cell.items.slice(0, 2).map((it) => (
                      <p
                        key={it.id}
                        className="text-[9px] truncate"
                        style={{ color: "#9a7d5a" }}
                      >
                        {it.name}
                      </p>
                    ))}
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-xs" style={{ color: "#9a7d5a" }}>
              Red = bills/debts · Green = income (logged or projected)
            </p>
          </Section>

          <Section
            title="Weekly pressure"
            subtitle="Due vs expected income each week"
          >
            <div className="space-y-3">
              {weekSummaries.map((week) => {
                const open =
                  expandedWeeks[week.weekNumber] ?? week.totalDue > 0;
                const isHeaviest =
                  heaviestWeek?.weekNumber === week.weekNumber &&
                  week.totalDue > 0;
                return (
                  <div
                    key={week.weekNumber}
                    className="rounded-xl"
                    style={{
                      background: isHeaviest
                        ? "rgba(248,113,113,0.07)"
                        : "rgba(107,68,35,0.12)",
                      border: `1px solid ${
                        isHeaviest
                          ? "rgba(248,113,113,0.4)"
                          : "rgba(107,68,35,0.4)"
                      }`,
                    }}
                  >
                    <button
                      onClick={() =>
                        setExpandedWeeks((prev) => ({
                          ...prev,
                          [week.weekNumber]: !open,
                        }))
                      }
                      className="w-full text-left p-4"
                    >
                      <div className="flex items-center justify-between">
                        <p
                          className="text-[10px] uppercase tracking-widest font-cinzel font-bold"
                          style={{
                            color: isHeaviest ? "#f87171" : "#9a7d5a",
                          }}
                        >
                          {week.label} {isHeaviest ? "⚠" : ""}
                        </p>
                        <span className="text-xs" style={{ color: "#6b4423" }}>
                          {open ? "▲" : "▼"}
                        </span>
                      </div>
                      <p className="text-xs mt-0.5" style={{ color: "#6b4423" }}>
                        {iso(week.start)} → {iso(week.end)}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-4">
                        <p
                          className="text-lg font-bold font-cinzel"
                          style={{ color: "#f87171" }}
                        >
                          Due {money(week.totalDue)}
                        </p>
                        <p
                          className="text-lg font-bold font-cinzel"
                          style={{ color: "#4ade80" }}
                        >
                          In {money(week.totalIncome)}
                        </p>
                      </div>
                    </button>
                    {open && (
                      <div className="px-4 pb-4 space-y-2">
                        {week.items.length === 0 ? (
                          <p
                            className="text-xs italic"
                            style={{ color: "#6b4423" }}
                          >
                            Quiet week.
                          </p>
                        ) : (
                          week.items.map((item) => (
                            <div
                              key={item.id}
                              className="rounded-lg p-3"
                              style={{
                                background: "rgba(15,8,4,0.5)",
                                border: "1px solid rgba(107,68,35,0.3)",
                              }}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p
                                    className="font-cinzel text-sm font-bold truncate"
                                    style={{ color: "#e8d5b7" }}
                                  >
                                    {item.name}
                                  </p>
                                  <p
                                    className="text-[10px] uppercase tracking-wide mt-0.5"
                                    style={{ color: "#6b4423" }}
                                  >
                                    {item.type}
                                    {item.frequency &&
                                    item.frequency !== "projected"
                                      ? ` · ${item.frequency}`
                                      : ""}{" "}
                                    · {iso(item.date)}
                                    {item.isProjected ? " · projected" : ""}
                                  </p>
                                </div>
                                <p
                                  className="font-cinzel font-bold shrink-0"
                                  style={{
                                    color:
                                      item.type === "income"
                                        ? "#4ade80"
                                        : "#c9a84c",
                                  }}
                                >
                                  {item.type === "income" ? "+" : ""}
                                  {money(item.amount)}
                                </p>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Section>

          <div
            className="rounded-xl px-6 py-4 flex items-center gap-3"
            style={{
              background: "rgba(245,230,200,0.06)",
              border: "1px solid rgba(201,168,76,0.2)",
            }}
          >
            <span className="text-xl shrink-0">🪶</span>
            <p className="text-sm italic" style={{ color: "#c9a84c" }}>
              &ldquo;Lost time is never found again.&rdquo; — Benjamin Franklin
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
