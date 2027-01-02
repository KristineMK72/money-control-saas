"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { clampMoney, money } from "@/lib/money/math";
import { currentMonthStartISO, todayLocalISO } from "@/lib/money/dates";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import BenBubble from "@/components/BenBubble";
import { BenEngine } from "@/lib/ben/engine";

type SpendRow = { id: string; amount: number | string | null; category: string | null; date_iso?: string | null };
type IncomeRow = { id: string; amount: number | string | null; date_iso: string | null; source_name?: string | null; created_at?: string | null };
type BillRow = { id: string; name: string | null; target?: number | string | null; monthly_target?: number | string | null; due_date?: string | null; due_day?: number | string | null };
type DebtRow = { id: string; name: string | null; balance?: number | string | null; min_payment?: number | string | null; monthly_min_payment?: number | string | null; due_date?: string | null; due_day?: number | string | null };
type PaymentRow = { id: string; amount: number | string | null; bill_id: string | null; debt_id: string | null; date_iso: string | null; created_at?: string | null };
type ProfileRow = { xp?: number | null; level?: number | null; reputation?: number | null };

function getColonialRank(rep: number) {
  if (rep >= 5000) return "Defender of the Treasury";
  if (rep >= 2500) return "Founding Financier";
  if (rep >= 1000) return "Governor";
  if (rep >= 500) return "Colonial Magistrate";
  if (rep >= 250) return "Treasury Keeper";
  if (rep >= 100) return "Town Recorder";
  return "Apprentice Clerk";
}

function billAmount(b: BillRow) {
  return clampMoney(b.monthly_target ?? b.target);
}
function debtMin(d: DebtRow) {
  return clampMoney(d.monthly_min_payment ?? d.min_payment);
}

function daysUntilISO(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const clean = String(iso).slice(0, 10);
  const target = new Date(`${clean}T00:00:00`);
  const today = new Date(`${todayLocalISO()}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

function effectiveDueDate(dueDate?: string | null, dueDay?: number | string | null): string | null {
  const day = Number(dueDay);
  const stored = dueDate ? String(dueDate).slice(0, 10) : null;
  const days = daysUntilISO(stored);
  if (stored && days !== null && days >= 0) return stored;
  if (day >= 1 && day <= 31) {
    const today = new Date(`${todayLocalISO()}T00:00:00`);
    const y = today.getFullYear();
    const m = today.getMonth();
    const thisLast = new Date(y, m + 1, 0).getDate();
    let due = new Date(y, m, Math.min(day, thisLast));
    if (due < today) {
      const nextLast = new Date(y, m + 2, 0).getDate();
      due = new Date(y, m + 1, Math.min(day, nextLast));
    }
    const mm = String(due.getMonth() + 1).padStart(2, "0");
    const dd = String(due.getDate()).padStart(2, "0");
    return `${due.getFullYear()}-${mm}-${dd}`;
  }
  return stored;
}

function Tile({ label, value, helper, color = "#c9a84c" }: { label: string; value: string; helper?: string; color?: string }) {
  return (
    <div className="rounded-xl p-4 text-center" style={{ background: "rgba(107,68,35,0.1)", border: "1px solid rgba(107,68,35,0.28)" }}>
      <p className="font-cinzel text-[10px] uppercase tracking-widest mb-1" style={{ color: "#7a5d3a" }}>{label}</p>
      <p className="font-cinzel text-xl font-bold" style={{ color }}>{value}</p>
      {helper && <p className="text-[11px] mt-1 italic" style={{ color: "#5a4030" }}>{helper}</p>}
    </div>
  );
}

function daysAgoISO(n: number) {
  const d = new Date(`${todayLocalISO()}T00:00:00`);
  d.setDate(d.getDate() - n);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function entryDate(row: { date_iso?: string | null; created_at?: string | null }) {
  return String(row.date_iso || row.created_at || "").slice(0, 10);
}

export default function DashboardPage() {
  const router = useRouter();
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const [viewMode, setViewMode] = useState<"month" | "cumulative">("month");
  const [spend, setSpend] = useState<SpendRow[]>([]);
  const [incomeRows, setIncomeRows] = useState<IncomeRow[]>([]);
  const [billsRows, setBillsRows] = useState<BillRow[]>([]);
  const [debtRows, setDebtRows] = useState<DebtRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    async function load() {
      setLoading(true);
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user) {
        setNotice("Sign in to see your dashboard.");
        setLoading(false);
        return;
      }
      const uid = session.user.id;
      const [spendRes, incomeRes, billsRes, debtsRes, paymentsRes, profileRes] = await Promise.all([
        supabase.from("spend_entries").select("id, amount, category, date_iso").eq("user_id", uid),
        supabase.from("income_entries").select("id, amount, date_iso, source_name, created_at").eq("user_id", uid),
        supabase.from("bills").select("id, name, target, monthly_target, due_date, due_day").eq("user_id", uid),
        supabase.from("debts").select("id, name, balance, min_payment, monthly_min_payment, due_date, due_day").eq("user_id", uid),
        supabase.from("payments").select("id, amount, bill_id, debt_id, date_iso, created_at").eq("user_id", uid),
        supabase.from("profiles").select("xp, level, reputation").eq("user_id", uid).maybeSingle(),
      ]);
      if (spendRes.error) setNotice(spendRes.error.message);
      if (incomeRes.error) setNotice(incomeRes.error.message);
      setSpend((spendRes.data || []) as SpendRow[]);
      setIncomeRows((incomeRes.data || []) as IncomeRow[]);
      setBillsRows((billsRes.data || []) as BillRow[]);
      setDebtRows((debtsRes.data || []) as DebtRow[]);
      setPayments((paymentsRes.data || []) as PaymentRow[]);
      setProfile((profileRes.data || null) as ProfileRow | null);
      setLoading(false);
    }
    void load();
  }, [supabase]);

  const monthStart = currentMonthStartISO();
  const last30Start = daysAgoISO(30);

  const totalIncome = useMemo(() => {
    return incomeRows.reduce((sum, row) => {
      const date = entryDate(row);
      if (viewMode === "month") {
        if (date && date < monthStart) return sum;
      }
      return sum + clampMoney(row.amount);
    }, 0);
  }, [incomeRows, viewMode, monthStart]);

  const incomeLast30 = useMemo(() => {
    return incomeRows.reduce((sum, row) => {
      const date = entryDate(row);
      if (date && date < last30Start) return sum;
      return sum + clampMoney(row.amount);
    }, 0);
  }, [incomeRows, last30Start]);

  const totalSpend = useMemo(() => {
    return spend.reduce((sum, row) => {
      const date = String(row.date_iso || "").slice(0, 10);
      if (viewMode === "month" && date && date < monthStart) return sum;
      return sum + clampMoney(row.amount);
    }, 0);
  }, [spend, viewMode, monthStart]);

  const paidByBill = useMemo(() => {
    const map: Record<string, number> = {};
    payments.forEach((p) => {
      if (!p.bill_id) return;
      const date = entryDate(p);
      if (viewMode === "month" && date && date < monthStart) return;
      map[p.bill_id] = (map[p.bill_id] || 0) + clampMoney(p.amount);
    });
    return map;
  }, [payments, viewMode, monthStart]);

  const paidByDebt = useMemo(() => {
    const map: Record<string, number> = {};
    payments.forEach((p) => {
      if (!p.debt_id) return;
      const date = entryDate(p);
      if (viewMode === "month" && date && date < monthStart) return;
      map[p.debt_id] = (map[p.debt_id] || 0) + clampMoney(p.amount);
    });
    return map;
  }, [payments, viewMode, monthStart]);

  const billsRemaining = useMemo(() => {
    return billsRows.reduce((sum, b) => {
      const target = billAmount(b);
      const paid = paidByBill[b.id] || 0;
      return sum + Math.max(0, target - paid);
    }, 0);
  }, [billsRows, paidByBill]);

  const debtMinsRemaining = useMemo(() => {
    return debtRows.reduce((sum, d) => {
      const target = debtMin(d);
      const paid = paidByDebt[d.id] || 0;
      return sum + Math.max(0, target - paid);
    }, 0);
  }, [debtRows, paidByDebt]);

  const totalObligations = totalSpend + billsRemaining + debtMinsRemaining;
  const net = totalIncome - totalObligations;
  const incomeGap = Math.max(0, totalObligations - totalIncome);
  const pressurePct =
    totalIncome > 0
      ? Math.min(999, (totalObligations / totalIncome) * 100)
      : totalObligations > 0
        ? 100
        : 0;
  const pressureColor = pressurePct > 75 || incomeGap > 0 ? "#f87171" : pressurePct > 40 ? "#f59e0b" : "#4ade80";
  const reputation = profile?.reputation ?? 0;
  const rank = getColonialRank(reputation);

  const overdueItems = useMemo(() => {
    const list: { name: string; amount: number; days: number; kind: string }[] = [];
    for (const b of billsRows) {
      const target = billAmount(b);
      const paid = paidByBill[b.id] || 0;
      const left = Math.max(0, target - paid);
      if (left <= 0) continue;
      const due = effectiveDueDate(b.due_date, b.due_day);
      const days = daysUntilISO(due);
      if (days !== null && days < 0) {
        list.push({ name: b.name || "Bill", amount: left, days, kind: "bill" });
      }
    }
    for (const d of debtRows) {
      const target = debtMin(d);
      const paid = paidByDebt[d.id] || 0;
      const left = Math.max(0, target - paid);
      if (left <= 0) continue;
      const due = effectiveDueDate(d.due_date, d.due_day);
      const days = daysUntilISO(due);
      if (days !== null && days < 0) {
        list.push({ name: d.name || "Debt", amount: left, days, kind: "debt" });
      }
    }
    return list.sort((a, b) => a.days - b.days);
  }, [billsRows, debtRows, paidByBill, paidByDebt]);

  const stillDue = billsRemaining + debtMinsRemaining;
  const ben = BenEngine.getForecastMessage({
    name: null,
    timeframeLabel: viewMode === "month" ? "This month in the Governor's Office" : "The full ledger",
    totalNeeded: stillDue,
    incomeSoFar: totalIncome,
    incomeGap: Math.max(0, stillDue - totalIncome),
    dailyIncomeNeeded: Math.max(1, Math.ceil(Math.max(0, stillDue - totalIncome) / 30)),
  });

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: "#1a0f0a" }}>
        <p className="font-cinzel" style={{ color: "#c9a84c" }}>Consulting the ledger…</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-28" style={{ background: "rgba(10,5,2,0.95)", fontFamily: "EB Garamond, serif" }}>
      <div className="mx-auto max-w-5xl px-4 py-6 space-y-5">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => router.push("/world")} className="rounded-full px-4 py-2 text-sm" style={{ border: "1px solid rgba(201,168,76,0.4)", color: "#c9a84c" }}>
            ← Back to Town
          </button>
        </div>

        <div>
          <p className="font-cinzel text-xs uppercase tracking-[0.22em]" style={{ color: "#5a4030" }}>AskBen Command Center</p>
          <h1 className="font-cinzel text-3xl font-bold mt-0.5" style={{ color: "#c9a84c" }}>Governor&apos;s Office</h1>
          <p className="mt-0.5 text-sm italic" style={{ color: "#7a5d3a" }}>Good morrow, Governor. The Treasury awaits thy guidance.</p>
        </div>

        <div className="rounded-2xl p-1" style={{ background: "rgba(12,6,3,0.5)" }}>
          <BenBubble message={ben.text} mood={ben.mood} />
        </div>

        {notice && <p className="text-sm rounded-lg p-3" style={{ background: "rgba(248,113,113,0.1)", color: "#f87171" }}>{notice}</p>}

        <div className="rounded-2xl p-5 text-center" style={{ background: "rgba(12,6,3,0.92)", border: "1px solid rgba(201,168,76,0.4)" }}>
          <p className="font-cinzel text-[10px] uppercase tracking-widest" style={{ color: "#7a5d3a" }}>Reputation</p>
          <p className="font-cinzel text-5xl font-bold mt-1" style={{ color: "#c9a84c" }}>{reputation}</p>
          <p className="text-sm mt-1" style={{ color: "#9a7d5a" }}>{rank}</p>
        </div>

        <div className="flex justify-end">
          <div className="inline-flex rounded-xl p-1 gap-1" style={{ background: "rgba(107,68,35,0.18)", border: "1px solid rgba(107,68,35,0.35)" }}>
            {(["month", "cumulative"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className="rounded-lg px-4 py-1.5 text-xs font-cinzel font-bold uppercase tracking-wide"
                style={viewMode === mode ? { background: "#c9a84c", color: "#1a0f0a" } : { color: "#7a5d3a" }}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Tile
            label="Income"
            value={money(totalIncome)}
            color="#c9a84c"
            helper={viewMode === "month" ? `This month · last 30d ${money(incomeLast30)}` : "All time"}
          />
          <Tile
            label="Still due"
            value={money(billsRemaining + debtMinsRemaining)}
            color={billsRemaining + debtMinsRemaining > 0 ? "#f87171" : "#4ade80"}
            helper="After payments this period"
          />
          <Tile label="Net" value={money(net)} color={net >= 0 ? "#4ade80" : "#f87171"} helper={net >= 0 ? "In the black" : "Deficit"} />
          <Tile label="Pressure" value={pressurePct > 0 ? `${pressurePct.toFixed(0)}%` : "—"} color={pressureColor} helper="Still due vs income" />
        </div>

        <div className="rounded-2xl p-5" style={{ background: "rgba(12,6,3,0.92)", border: "1px solid rgba(107,68,35,0.42)" }}>
          <h2 className="font-cinzel text-base font-bold mb-3" style={{ color: "#c9a84c" }}>Breakdown</h2>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between"><span style={{ color: "#9a7d5a" }}>Bills remaining</span><span style={{ color: "#60a5fa" }}>{money(billsRemaining)}</span></div>
            <div className="flex justify-between"><span style={{ color: "#9a7d5a" }}>Debt mins remaining</span><span style={{ color: "#f87171" }}>{money(debtMinsRemaining)}</span></div>
            <div className="flex justify-between"><span style={{ color: "#9a7d5a" }}>Spend logged</span><span style={{ color: "#f59e0b" }}>{money(totalSpend)}</span></div>
            <div className="flex justify-between"><span style={{ color: "#9a7d5a" }}>Income entries</span><span style={{ color: "#e8d5b7" }}>{incomeRows.length}</span></div>
            <div className="flex justify-between border-t pt-2" style={{ borderColor: "rgba(107,68,35,0.3)" }}>
              <span style={{ color: "#9a7d5a" }}>Debts tracked</span>
              <span style={{ color: "#e8d5b7" }}>{debtRows.length}</span>
            </div>
          </div>
        </div>

        <div className="rounded-2xl p-5" style={{ background: "rgba(12,6,3,0.92)", border: "1px solid rgba(107,68,35,0.42)" }}>
          <h2 className="font-cinzel text-base font-bold mb-3" style={{ color: "#c9a84c" }}>Overdue</h2>
          {overdueItems.length === 0 ? (
            <p className="text-sm italic" style={{ color: "#4ade80" }}>Nothing overdue — paid items and future due dates are clear.</p>
          ) : (
            <div className="space-y-2">
              {overdueItems.map((item) => (
                <div key={`${item.kind}-${item.name}-${item.days}`} className="flex justify-between text-sm">
                  <span style={{ color: "#e8d5b7" }}>
                    {item.name}
                    <span className="text-xs ml-1" style={{ color: "#9a7d5a" }}>
                      · {Math.abs(item.days)}d past
                    </span>
                  </span>
                  <span style={{ color: "#f87171" }}>{money(item.amount)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {totalIncome === 0 && incomeRows.length === 0 && (
          <p className="text-xs text-center" style={{ color: "#9a7d5a" }}>
            No income logged yet. Add pay under Income so the Governor&apos;s Office can balance the books.
          </p>
        )}
        {totalIncome === 0 && incomeRows.length > 0 && viewMode === "month" && (
          <p className="text-xs text-center" style={{ color: "#9a7d5a" }}>
            No income dated this month. Switch to{" "}
            <button type="button" className="underline" style={{ color: "#c9a84c" }} onClick={() => setViewMode("cumulative")}>
              cumulative
            </button>{" "}
            or check last 30 days above.
          </p>
        )}
      </div>
    </div>
  );
}
