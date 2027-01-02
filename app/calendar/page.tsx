"use client";

import { useEffect, useMemo, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { clampMoney, money } from "@/lib/money/math";
import {
  normalizeFrequency,
  expandObligationDates,
  detectIncomeCadence,
  expandProjectedIncome,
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

type CalendarItem = {
  id: string;
  name: string;
  amount: number;
  date: Date;
  type: "bill" | "debt" | "income" | "payday";
  frequency: PayFrequency | "projected";
};

function iso(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function billAmount(bill: BillRow) {
  return clampMoney(bill.monthly_target ?? bill.target);
}
function debtMinimum(debt: DebtRow) {
  return clampMoney(debt.monthly_min_payment ?? debt.min_payment);
}

function debtFrequency(debt: DebtRow): PayFrequency {
  const note = String(debt.note || "").toLowerCase();
  if (note.includes("freq:weekly") || note.includes("frequency:weekly")) return "weekly";
  if (note.includes("freq:biweekly") || note.includes("frequency:biweekly")) return "biweekly";
  if (note.includes("freq:once") || note.includes("frequency:once")) return "once";
  if (note.includes("freq:monthly") || note.includes("frequency:monthly")) return "monthly";
  return normalizeFrequency(null, debt.is_monthly);
}

export default function CalendarPage() {
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const [bills, setBills] = useState<BillRow[]>([]);
  const [debts, setDebts] = useState<DebtRow[]>([]);
  const [income, setIncome] = useState<IncomeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [viewDate, setViewDate] = useState(() => {
    const t = new Date();
    return new Date(t.getFullYear(), t.getMonth(), 1);
  });

  const viewYear = viewDate.getFullYear();
  const viewMonth = viewDate.getMonth();

  useEffect(() => {
    async function load() {
      setLoading(true);
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();
      if (error || !user) {
        setMessage(error?.message || "Sign in to view the calendar.");
        setLoading(false);
        return;
      }
      const [billsRes, debtsRes, incomeRes] = await Promise.all([
        supabase.from("bills").select("*").eq("user_id", user.id),
        supabase.from("debts").select("*").eq("user_id", user.id),
        supabase.from("income_entries").select("id, amount, date_iso, source_name").eq("user_id", user.id),
      ]);
      setBills((billsRes.data || []) as BillRow[]);
      setDebts((debtsRes.data || []) as DebtRow[]);
      setIncome((incomeRes.data || []) as IncomeRow[]);
      setLoading(false);
    }
    void load();
  }, [supabase, viewMonth, viewYear]);

  const items = useMemo(() => {
    const start = new Date(viewYear, viewMonth, 1, 0, 0, 0, 0);
    const end = new Date(viewYear, viewMonth + 1, 0, 23, 59, 59, 999);
    const out: CalendarItem[] = [];

    for (const bill of bills) {
      const freq = normalizeFrequency(bill.due, bill.is_monthly);
      const amt = billAmount(bill);
      if (amt <= 0) continue;
      const dates = expandObligationDates({
        frequency: freq,
        dueDate: bill.due_date,
        dueDay: bill.due_day,
        rangeStart: start,
        rangeEnd: end,
      });
      for (const dateIso of dates) {
        out.push({
          id: `bill-${bill.id}-${dateIso}`,
          name: bill.name,
          amount: amt,
          date: new Date(`${dateIso}T12:00:00`),
          type: "bill",
          frequency: freq,
        });
      }
    }

    for (const debt of debts) {
      const freq = debtFrequency(debt);
      const amt = debtMinimum(debt);
      if (amt <= 0) continue;
      const dates = expandObligationDates({
        frequency: freq,
        dueDate: debt.due_date,
        dueDay: debt.due_day,
        rangeStart: start,
        rangeEnd: end,
      });
      for (const dateIso of dates) {
        out.push({
          id: `debt-${debt.id}-${dateIso}`,
          name: debt.name,
          amount: amt,
          date: new Date(`${dateIso}T12:00:00`),
          type: "debt",
          frequency: freq,
        });
      }
    }

    // Logged paydays in this month
    for (const row of income) {
      const dateIso = String(row.date_iso || "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) continue;
      const d = new Date(`${dateIso}T12:00:00`);
      if (d < start || d > end) continue;
      const amt = clampMoney(row.amount);
      if (amt <= 0) continue;
      out.push({
        id: `income-${row.id}`,
        name: row.source_name || "Payday",
        amount: amt,
        date: d,
        type: "income",
        frequency: "once",
      });
    }

    // Projected future paydays from detected cadence
    const cadence = detectIncomeCadence(income);
    if (cadence.sampleCount > 0 && cadence.perPayAmount > 0) {
      const projected = expandProjectedIncome(cadence, start, end);
      for (const p of projected) {
        // Skip if we already logged income that day
        if (out.some((i) => i.type === "income" && iso(i.date) === p.date)) continue;
        out.push({
          id: `payday-${p.date}`,
          name: `Payday (${cadence.frequency})`,
          amount: p.amount,
          date: new Date(`${p.date}T12:00:00`),
          type: "payday",
          frequency: "projected",
        });
      }
    }

    return out.sort((a, b) => a.date.getTime() - b.date.getTime());
  }, [bills, debts, income, viewMonth, viewYear]);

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
        .filter((i) => i.type === "bill" || i.type === "debt")
        .reduce((s, i) => s + i.amount, 0);
      const pay = dayItems
        .filter((i) => i.type === "income" || i.type === "payday")
        .reduce((s, i) => s + i.amount, 0);
      return { dayNumber, date, items: dayItems, due, pay };
    });
  }, [items, viewMonth, viewYear]);

  const monthLabel = viewDate.toLocaleString("en-US", { month: "long", year: "numeric" });

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: "#1a0f0a" }}>
        <p className="font-cinzel" style={{ color: "#c9a84c" }}>
          Consulting the almanac…
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-28" style={{ background: "rgba(10,5,2,0.95)", fontFamily: "EB Garamond, serif" }}>
      <div className="mx-auto max-w-5xl px-4 py-6 space-y-5">
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-cinzel text-2xl font-bold" style={{ color: "#c9a84c" }}>
            AskBen Calendar
          </h1>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setViewDate(new Date(viewYear, viewMonth - 1, 1))}
              className="rounded-lg px-3 py-1 text-xs"
              style={{ border: "1px solid rgba(201,168,76,0.4)", color: "#c9a84c" }}
            >
              Prev
            </button>
            <button
              type="button"
              onClick={() => setViewDate(new Date(viewYear, viewMonth + 1, 1))}
              className="rounded-lg px-3 py-1 text-xs"
              style={{ border: "1px solid rgba(201,168,76,0.4)", color: "#c9a84c" }}
            >
              Next
            </button>
          </div>
        </div>
        <p className="text-sm italic" style={{ color: "#9a7d5a" }}>
          {monthLabel} · red = bills/debts · green = paydays
        </p>
        {message && (
          <p className="text-sm" style={{ color: "#f87171" }}>
            {message}
          </p>
        )}

        <div className="grid grid-cols-7 gap-1 text-center text-[10px] uppercase tracking-wide mb-1" style={{ color: "#9a7d5a" }}>
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
            <div key={d}>{d}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {calendarCells.map((cell, idx) =>
            !cell ? (
              <div key={`empty-${idx}`} className="min-h-[72px] rounded-lg" />
            ) : (
              <div
                key={cell.dayNumber}
                className="min-h-[72px] rounded-lg p-1.5 text-left"
                style={{
                  background:
                    cell.pay > 0
                      ? "rgba(74,222,128,0.1)"
                      : cell.due > 0
                        ? "rgba(248,113,113,0.08)"
                        : "rgba(107,68,35,0.12)",
                  border: "1px solid rgba(107,68,35,0.25)",
                }}
              >
                <p className="text-xs font-bold" style={{ color: "#c9a84c" }}>
                  {cell.dayNumber}
                </p>
                {cell.items.slice(0, 3).map((item) => (
                  <p
                    key={item.id}
                    className="text-[9px] leading-tight truncate"
                    style={{
                      color:
                        item.type === "income" || item.type === "payday" ? "#4ade80" : "#f87171",
                    }}
                    title={`${item.name} · ${item.frequency}`}
                  >
                    {item.type === "payday" ? "💰 " : item.type === "income" ? "+ " : ""}
                    {item.name}
                    {item.frequency === "biweekly"
                      ? " (bi)"
                      : item.frequency === "weekly"
                        ? " (wk)"
                        : item.frequency === "projected"
                          ? " ~"
                          : ""}
                  </p>
                ))}
                {cell.items.length > 3 && (
                  <p className="text-[9px]" style={{ color: "#9a7d5a" }}>
                    +{cell.items.length - 3} more
                  </p>
                )}
                {cell.pay > 0 && (
                  <p className="text-[10px] font-bold" style={{ color: "#4ade80" }}>
                    +{money(cell.pay)}
                  </p>
                )}
                {cell.due > 0 && (
                  <p className="text-[10px] font-bold" style={{ color: "#f87171" }}>
                    −{money(cell.due)}
                  </p>
                )}
              </div>
            )
          )}
        </div>

        <div className="rounded-xl p-4" style={{ background: "rgba(12,6,3,0.92)", border: "1px solid rgba(107,68,35,0.35)" }}>
          <h2 className="font-cinzel font-bold mb-2" style={{ color: "#c9a84c" }}>
            This month
          </h2>
          <div className="space-y-1">
            {items.length === 0 && (
              <p className="text-xs italic" style={{ color: "#9a7d5a" }}>
                No obligations or paydays for this month.
              </p>
            )}
            {items.map((item) => (
              <div
                key={item.id}
                className="flex justify-between text-sm py-1"
                style={{ borderTop: "1px solid rgba(107,68,35,0.2)" }}
              >
                <span style={{ color: "#e8d5b7" }}>
                  {item.name}
                  <span className="text-xs ml-1" style={{ color: "#9a7d5a" }}>
                    · {item.type} · {iso(item.date)}
                  </span>
                </span>
                <span
                  style={{
                    color: item.type === "income" || item.type === "payday" ? "#4ade80" : "#f87171",
                  }}
                >
                  {item.type === "income" || item.type === "payday" ? "+" : "−"}
                  {money(item.amount)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
