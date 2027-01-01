"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { clampMoney, money } from "@/lib/money/math";
import { currentMonthStartISO } from "@/lib/money/dates";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

type SpendRow = { id: string; amount: number | string | null; category: string | null; date_iso?: string | null };
type IncomeRow = { id: string; amount: number | string | null; date_iso: string | null; source_name?: string | null };
type BillRow = { id: string; name: string | null; target?: number | string | null; monthly_target?: number | string | null };
type DebtRow = { id: string; name: string | null; balance?: number | string | null; min_payment?: number | string | null; monthly_min_payment?: number | string | null; apr?: number | string | null };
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

function Tile({ label, value, helper, color = "#c9a84c" }: { label: string; value: string; helper?: string; color?: string }) {
  return (
    <div className="rounded-xl p-4 text-center" style={{ background: "rgba(107,68,35,0.1)", border: "1px solid rgba(107,68,35,0.28)" }}>
      <p className="font-cinzel text-[10px] uppercase tracking-widest mb-1" style={{ color: "#7a5d3a" }}>{label}</p>
      <p className="font-cinzel text-xl font-bold" style={{ color }}>{value}</p>
      {helper && <p className="text-[11px] mt-1 italic" style={{ color: "#5a4030" }}>{helper}</p>}
    </div>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const [viewMode, setViewMode] = useState<"month" | "cumulative">("month");
  const [spend, setSpend] = useState<SpendRow[]>([]);
  const [incomeRows, setIncomeRows] = useState<IncomeRow[]>([]);
  const [billsRows, setBillsRows] = useState<BillRow[]>([]);
  const [debtRows, setDebtRows] = useState<DebtRow[]>([]);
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
      const [spendRes, incomeRes, billsRes, debtsRes, profileRes] = await Promise.all([
        supabase.from("spend_entries").select("id, amount, category, date_iso").eq("user_id", uid),
        supabase.from("income_entries").select("id, amount, date_iso, source_name").eq("user_id", uid),
        supabase.from("bills").select("id, name, target, monthly_target").eq("user_id", uid),
        supabase.from("debts").select("id, name, balance, min_payment, monthly_min_payment, apr").eq("user_id", uid),
        supabase.from("profiles").select("xp, level, reputation").eq("user_id", uid).maybeSingle(),
      ]);
      if (spendRes.error) setNotice(spendRes.error.message);
      if (incomeRes.error) setNotice(incomeRes.error.message);
      setSpend((spendRes.data || []) as SpendRow[]);
      setIncomeRows((incomeRes.data || []) as IncomeRow[]);
      setBillsRows((billsRes.data || []) as BillRow[]);
      setDebtRows((debtsRes.data || []) as DebtRow[]);
      setProfile((profileRes.data || null) as ProfileRow | null);
      setLoading(false);
    }
    void load();
  }, [supabase]);

  const monthStart = currentMonthStartISO();

  const totalIncome = useMemo(() => {
    return incomeRows.reduce((sum, row) => {
      const date = String(row.date_iso || "").slice(0, 10);
      if (viewMode === "month" && date && date < monthStart) return sum;
      return sum + clampMoney(row.amount);
    }, 0);
  }, [incomeRows, viewMode, monthStart]);

  const totalSpend = useMemo(() => {
    return spend.reduce((sum, row) => {
      const date = String(row.date_iso || "").slice(0, 10);
      if (viewMode === "month" && date && date < monthStart) return sum;
      return sum + clampMoney(row.amount);
    }, 0);
  }, [spend, viewMode, monthStart]);

  const bills = useMemo(() => billsRows.reduce((s, b) => s + billAmount(b), 0), [billsRows]);
  const totalDebtMinimums = useMemo(() => debtRows.reduce((s, d) => s + debtMin(d), 0), [debtRows]);
  const totalObligations = totalSpend + bills + totalDebtMinimums;
  const net = totalIncome - totalObligations;
  const incomeGap = Math.max(0, totalObligations - totalIncome);
  const pressurePct = totalIncome > 0 ? Math.min(999, (totalObligations / totalIncome) * 100) : totalObligations > 0 ? 100 : 0;
  const pressureColor = pressurePct > 75 || incomeGap > 0 ? "#f87171" : pressurePct > 40 ? "#f59e0b" : "#4ade80";
  const reputation = profile?.reputation ?? 0;
  const rank = getColonialRank(reputation);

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
          <Tile label="Income" value={money(totalIncome)} color="#c9a84c" />
          <Tile label="Obligations" value={money(totalObligations)} color={totalObligations > totalIncome ? "#f87171" : "#f59e0b"} />
          <Tile label="Net" value={money(net)} color={net >= 0 ? "#4ade80" : "#f87171"} helper={net >= 0 ? "In the black" : "Deficit"} />
          <Tile label="Pressure" value={pressurePct > 0 ? `${pressurePct.toFixed(0)}%` : "—"} color={pressureColor} helper="Debt vs income" />
        </div>

        <div className="rounded-2xl p-5" style={{ background: "rgba(12,6,3,0.92)", border: "1px solid rgba(107,68,35,0.42)" }}>
          <h2 className="font-cinzel text-base font-bold mb-3" style={{ color: "#c9a84c" }}>Breakdown</h2>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between"><span style={{ color: "#9a7d5a" }}>Bills</span><span style={{ color: "#60a5fa" }}>{money(bills)}</span></div>
            <div className="flex justify-between"><span style={{ color: "#9a7d5a" }}>Debt minimums</span><span style={{ color: "#f87171" }}>{money(totalDebtMinimums)}</span></div>
            <div className="flex justify-between"><span style={{ color: "#9a7d5a" }}>Spend</span><span style={{ color: "#f59e0b" }}>{money(totalSpend)}</span></div>
            <div className="flex justify-between border-t pt-2" style={{ borderColor: "rgba(107,68,35,0.3)" }}>
              <span style={{ color: "#9a7d5a" }}>Debts tracked</span>
              <span style={{ color: "#e8d5b7" }}>{debtRows.length}</span>
            </div>
          </div>
        </div>

        <p className="text-xs text-center italic" style={{ color: "#5a4030" }}>
          Totals are live from your income, bills, debts, and spend — not a stale master view.
        </p>
      </div>
    </div>
  );
}
