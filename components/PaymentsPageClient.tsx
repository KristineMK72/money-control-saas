"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { clampMoney, money } from "@/lib/money/math";
import { todayLocalISO } from "@/lib/money/dates";
import { resolveNextDueDate, type PayFrequency } from "@/lib/money/recurring";
import { playCashRegister, playError } from "@/lib/sounds";

type BillRow = {
  id: string;
  name: string | null;
  target?: number | string | null;
  monthly_target?: number | string | null;
  due_date?: string | null;
  due?: string | null;
  due_day?: number | string | null;
  is_monthly?: boolean | null;
};

type DebtRow = {
  id: string;
  name: string | null;
  balance?: number | string | null;
  min_payment?: number | string | null;
  monthly_min_payment?: number | string | null;
  due_date?: string | null;
  due_day?: number | string | null;
  is_monthly?: boolean | null;
  note?: string | null;
};

type PaymentRow = {
  id: string;
  amount: number | string | null;
  merchant?: string | null;
  bill_id?: string | null;
  debt_id?: string | null;
  date_iso?: string | null;
  note?: string | null;
};

function billAmt(b: BillRow) {
  return clampMoney(b.monthly_target ?? b.target);
}
function debtAmt(d: DebtRow) {
  return clampMoney(d.monthly_min_payment ?? d.min_payment);
}

function debtFreq(d: DebtRow): PayFrequency {
  const note = String(d.note || "").toLowerCase();
  if (note.includes("freq:weekly")) return "weekly";
  if (note.includes("freq:biweekly")) return "biweekly";
  if (note.includes("freq:once")) return "once";
  if (d.is_monthly === false) return "biweekly";
  return "monthly";
}

function billFreq(b: BillRow): PayFrequency {
  const raw = String(b.due || "").toLowerCase();
  if (raw.includes("biweekly")) return "biweekly";
  if (raw.includes("weekly")) return "weekly";
  if (raw.includes("once")) return "once";
  if (b.is_monthly === false) return "biweekly";
  return "monthly";
}

function readQueryParams() {
  if (typeof window === "undefined") return { type: null as string | null, id: null as string | null };
  const q = new URLSearchParams(window.location.search);
  return { type: q.get("type"), id: q.get("id") };
}

export default function PaymentsPageClient() {
  const router = useRouter();
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);

  const [bills, setBills] = useState<BillRow[]>([]);
  const [debts, setDebts] = useState<DebtRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const [kind, setKind] = useState<"bill" | "debt">("bill");
  const [selectedId, setSelectedId] = useState("");
  const [amount, setAmount] = useState("");
  const [dateIso, setDateIso] = useState(todayLocalISO());

  useEffect(() => {
    void (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setLoading(false);
        return;
      }
      setUserId(user.id);
      const [b, d, p] = await Promise.all([
        supabase.from("bills").select("*").eq("user_id", user.id),
        supabase.from("debts").select("*").eq("user_id", user.id),
        supabase
          .from("payments")
          .select("*")
          .eq("user_id", user.id)
          .order("date_iso", { ascending: false })
          .limit(40),
      ]);
      setBills((b.data || []) as BillRow[]);
      setDebts((d.data || []) as DebtRow[]);
      setPayments((p.data || []) as PaymentRow[]);

      const { type: qType, id: qId } = readQueryParams();
      if (qType === "debt" || qType === "bill") setKind(qType);
      if (qId) setSelectedId(qId);

      setLoading(false);
    })();
  }, [supabase]);

  useEffect(() => {
    if (!selectedId) {
      setAmount("");
      return;
    }
    if (kind === "bill") {
      const b = bills.find((x) => x.id === selectedId);
      if (b) setAmount(String(billAmt(b) || ""));
    } else {
      const d = debts.find((x) => x.id === selectedId);
      if (d) setAmount(String(debtAmt(d) || ""));
    }
  }, [selectedId, kind, bills, debts]);

  async function recordPayment() {
    if (!userId) return;
    const amt = clampMoney(amount);
    if (!selectedId || amt <= 0) {
      playError();
      setMessage("Choose an item and enter an amount.");
      return;
    }
    setSaving(true);

    const isBill = kind === "bill";
    const bill = isBill ? bills.find((b) => b.id === selectedId) : null;
    const debt = !isBill ? debts.find((d) => d.id === selectedId) : null;
    const name = (bill?.name || debt?.name || "Payment").trim();

    const { error } = await supabase.from("payments").insert({
      user_id: userId,
      bill_id: isBill ? selectedId : null,
      debt_id: !isBill ? selectedId : null,
      merchant: name,
      amount: amt,
      date_iso: dateIso || todayLocalISO(),
      note: "Recorded in Payment Hall",
    });

    if (error) {
      setSaving(false);
      playError();
      setMessage(error.message);
      return;
    }

    try {
      if (isBill && bill) {
        const freq = billFreq(bill);
        if (freq !== "once") {
          let advanced: string | null = null;
          if (freq === "monthly" && bill.due_day) {
            const day = Number(bill.due_day);
            const base = new Date(`${todayLocalISO()}T12:00:00`);
            base.setMonth(base.getMonth() + 1);
            const last = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
            base.setDate(Math.min(day, last));
            const mm = String(base.getMonth() + 1).padStart(2, "0");
            const dd = String(base.getDate()).padStart(2, "0");
            advanced = `${base.getFullYear()}-${mm}-${dd}`;
          } else if (freq === "biweekly") {
            const anchor = new Date(`${bill.due_date || todayLocalISO()}T12:00:00`);
            const today = new Date(`${todayLocalISO()}T12:00:00`);
            while (anchor <= today) anchor.setDate(anchor.getDate() + 14);
            const mm = String(anchor.getMonth() + 1).padStart(2, "0");
            const dd = String(anchor.getDate()).padStart(2, "0");
            advanced = `${anchor.getFullYear()}-${mm}-${dd}`;
          } else {
            advanced = resolveNextDueDate({
              frequency: freq,
              dueDate: bill.due_date,
              dueDay: bill.due_day != null ? Number(bill.due_day) : null,
            });
          }
          if (advanced) {
            await supabase
              .from("bills")
              .update({ due_date: advanced })
              .eq("id", bill.id)
              .eq("user_id", userId);
          }
        }
      }
      if (!isBill && debt) {
        const freq = debtFreq(debt);
        if (freq !== "once") {
          let advanced: string | null = null;
          if (freq === "monthly" && debt.due_day) {
            const day = Number(debt.due_day);
            const base = new Date(`${todayLocalISO()}T12:00:00`);
            base.setMonth(base.getMonth() + 1);
            const last = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
            base.setDate(Math.min(day, last));
            const mm = String(base.getMonth() + 1).padStart(2, "0");
            const dd = String(base.getDate()).padStart(2, "0");
            advanced = `${base.getFullYear()}-${mm}-${dd}`;
          } else if (freq === "biweekly") {
            const anchor = new Date(`${debt.due_date || todayLocalISO()}T12:00:00`);
            const today = new Date(`${todayLocalISO()}T12:00:00`);
            while (anchor <= today) anchor.setDate(anchor.getDate() + 14);
            const mm = String(anchor.getMonth() + 1).padStart(2, "0");
            const dd = String(anchor.getDate()).padStart(2, "0");
            advanced = `${anchor.getFullYear()}-${mm}-${dd}`;
          } else {
            advanced = resolveNextDueDate({
              frequency: freq,
              dueDate: debt.due_date,
              dueDay: debt.due_day != null ? Number(debt.due_day) : null,
            });
          }
          if (advanced) {
            await supabase
              .from("debts")
              .update({ due_date: advanced })
              .eq("id", debt.id)
              .eq("user_id", userId);
          }
        }
      }
    } catch {
      /* non-fatal */
    }

    playCashRegister();
    setMessage(`Payment of ${money(amt)} recorded for ${name}.`);
    setSaving(false);

    const [b, d, p] = await Promise.all([
      supabase.from("bills").select("*").eq("user_id", userId),
      supabase.from("debts").select("*").eq("user_id", userId),
      supabase
        .from("payments")
        .select("*")
        .eq("user_id", userId)
        .order("date_iso", { ascending: false })
        .limit(40),
    ]);
    setBills((b.data || []) as BillRow[]);
    setDebts((d.data || []) as DebtRow[]);
    setPayments((p.data || []) as PaymentRow[]);
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: "#1a0f0a" }}>
        <p className="font-cinzel" style={{ color: "#c9a84c" }}>
          Opening the Payment Hall…
        </p>
      </div>
    );
  }

  const options = kind === "bill" ? bills : debts;

  return (
    <div className="min-h-screen pb-28" style={{ background: "rgba(10,5,2,0.95)", fontFamily: "EB Garamond, serif" }}>
      <div className="mx-auto max-w-lg px-4 py-6 space-y-5">
        <button
          type="button"
          onClick={() => router.push("/world")}
          className="rounded-full px-4 py-2 text-sm"
          style={{ border: "1px solid rgba(201,168,76,0.4)", color: "#c9a84c" }}
        >
          ← Back to Town
        </button>

        <h1 className="font-cinzel text-3xl font-bold" style={{ color: "#c9a84c" }}>
          Payment Hall
        </h1>
        <p className="text-sm italic" style={{ color: "#9a7d5a" }}>
          Record a payment. Recurring bills advance to the next due date.
        </p>

        {message && (
          <p className="text-sm rounded-lg p-3" style={{ background: "rgba(74,222,128,0.1)", color: "#4ade80" }}>
            {message}
          </p>
        )}

        <div className="grid grid-cols-2 gap-2">
          {(["bill", "debt"] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setKind(k);
                setSelectedId("");
              }}
              className="rounded-xl py-3 font-cinzel font-bold"
              style={
                kind === k
                  ? { background: "#c9a84c", color: "#1a0f0a" }
                  : { border: "1px solid rgba(201,168,76,0.35)", color: "#c9a84c" }
              }
            >
              {k === "bill" ? "Bill" : "Debt"}
            </button>
          ))}
        </div>

        <label className="block text-sm">
          <span style={{ color: "#c9a84c" }}>Item</span>
          <select
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
            className="mt-1 w-full rounded-lg px-3 py-2 text-black"
          >
            <option value="">Select…</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-sm">
          <span style={{ color: "#c9a84c" }}>Amount</span>
          <input
            type="number"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="mt-1 w-full rounded-lg px-3 py-2 text-black"
          />
        </label>

        <label className="block text-sm">
          <span style={{ color: "#c9a84c" }}>Date</span>
          <input
            type="date"
            value={dateIso}
            onChange={(e) => setDateIso(e.target.value)}
            className="mt-1 w-full rounded-lg px-3 py-2 text-black"
          />
        </label>

        <button
          type="button"
          disabled={saving}
          onClick={() => void recordPayment()}
          className="w-full rounded-xl py-3 font-cinzel font-bold disabled:opacity-50"
          style={{ background: "#c9a84c", color: "#1a0f0a" }}
        >
          {saving ? "Recording…" : "Record Payment"}
        </button>

        <div className="rounded-2xl p-4" style={{ background: "rgba(12,6,3,0.92)", border: "1px solid rgba(107,68,35,0.4)" }}>
          <h2 className="font-cinzel font-bold mb-2" style={{ color: "#c9a84c" }}>
            Recent payments
          </h2>
          <div className="space-y-2 text-sm">
            {payments.length === 0 && (
              <p className="italic" style={{ color: "#9a7d5a" }}>
                No payments yet.
              </p>
            )}
            {payments.map((p) => (
              <div key={p.id} className="flex justify-between">
                <span style={{ color: "#e8d5b7" }}>
                  {p.merchant || "Payment"}
                  <span className="text-xs ml-1" style={{ color: "#9a7d5a" }}>
                    · {String(p.date_iso || "").slice(0, 10)}
                  </span>
                </span>
                <span style={{ color: "#4ade80" }}>{money(p.amount)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
