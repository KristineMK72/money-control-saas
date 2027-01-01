"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { clampMoney } from "@/lib/money/math";
import { currentMonthStartISO, daysUntil } from "@/lib/money/dates";
import {
  prioritizeMoneyItems,
  type PriorityInput,
} from "@/lib/money/priorityV2";
import { playCoins, playError, playWrite } from "@/lib/sounds";
import BillDebtScanPanel from "@/components/BillDebtScanPanel";
import {
  resolveNextDueDate,
  type PayFrequency,
} from "@/lib/money/recurring";

const POST_OFFICE_BG = "/D3F7077D-703F-49EE-8F9C-7709C1485D7B.png";
const BILL_CATS = [
  "household",
  "utilities",
  "transportation",
  "insurance",
  "subscriptions",
  "medical",
  "other",
];

type BillRow = {
  id: string;
  name: string;
  target: number | string | null;
  monthly_target: number | string | null;
  category: string | null;
  due_date: string | null;
  due: string | null;
  due_day: number | string | null;
  is_monthly: boolean | null;
  focus: boolean | null;
  kind: string | null;
};

type DebtRow = {
  id: string;
  name: string;
  kind: "credit" | "loan";
  balance: number | string | null;
  min_payment: number | string | null;
  monthly_min_payment: number | string | null;
  due_date: string | null;
  due_day: number | null;
  apr: number | string | null;
  is_monthly?: boolean | null;
  note?: string | null;
};

type PaymentRow = {
  id: string;
  amount: number | string | null;
  bill_id: string | null;
  debt_id?: string | null;
  date_iso: string;
};

function billAmount(b: BillRow) {
  return clampMoney(b.monthly_target ?? b.target);
}
function debtMin(d: DebtRow) {
  return clampMoney(d.monthly_min_payment ?? d.min_payment ?? 0);
}
function getDueDay(date: string) {
  if (!date) return null;
  return new Date(`${date}T00:00:00`).getDate();
}
function dueLabel(date: string | null) {
  const d = daysUntil(date);
  if (d === null) return "No due date";
  if (d < 0) return `Overdue ${Math.abs(d)}d`;
  if (d === 0) return "Due today";
  if (d === 1) return "Due tomorrow";
  return `Due in ${d} days`;
}

export default function BillsPageClient() {
  const router = useRouter();
  const [supabase] = useState(() => createSupabaseBrowserClient());
  const [activeTab, setActiveTab] = useState<"bill" | "debt">("bill");
  const [showAdd, setShowAdd] = useState(false);
  const [bills, setBills] = useState<BillRow[]>([]);
  const [debts, setDebts] = useState<DebtRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [editingBillId, setEditingBillId] = useState<string | null>(null);
  const [editingDebtId, setEditingDebtId] = useState<string | null>(null);
  const [bName, setBName] = useState("");
  const [bAmt, setBAmt] = useState("");
  const [bCat, setBCat] = useState("household");
  const [bDue, setBDue] = useState("");
  const [bFreq, setBFreq] = useState<PayFrequency>("monthly");
  const [dName, setDName] = useState("");
  const [dBal, setDBal] = useState("");
  const [dMin, setDMin] = useState("");
  const [dKind, setDKind] = useState<"credit" | "loan">("credit");
  const [dDue, setDDue] = useState("");
  const [dApr, setDApr] = useState("");
  const [dFreq, setDFreq] = useState<PayFrequency>("monthly");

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
        supabase.from("bills").select("*").eq("user_id", user.id).order("due_date"),
        supabase.from("debts").select("*").eq("user_id", user.id).order("due_date"),
        supabase
          .from("payments")
          .select("*")
          .eq("user_id", user.id)
          .order("date_iso", { ascending: false })
          .limit(100),
      ]);
      setBills((b.data || []) as BillRow[]);
      setDebts((d.data || []) as DebtRow[]);
      setPayments((p.data || []) as PaymentRow[]);
      setLoading(false);
    })();
  }, [supabase]);

  function showMsg(text: string) {
    setMessage(text);
    setTimeout(() => setMessage(""), 3500);
  }

  function resetForms() {
    setEditingBillId(null);
    setEditingDebtId(null);
    setBName("");
    setBAmt("");
    setBCat("household");
    setBDue("");
    setBFreq("monthly");
    setDName("");
    setDBal("");
    setDMin("");
    setDKind("credit");
    setDDue("");
    setDApr("");
    setDFreq("monthly");
  }

  async function saveBill() {
    if (!userId) return;
    const amount = clampMoney(bAmt);
    if (!bName.trim() || amount <= 0) {
      playError();
      showMsg("Enter a bill name and amount.");
      return;
    }
    setSaving(true);
    const dueDay = getDueDay(bDue);
    const nextDue = resolveNextDueDate({
      frequency: bFreq,
      dueDate: bDue || null,
      dueDay,
    });
    const payload = {
      user_id: userId,
      name: bName.trim(),
      target: amount,
      monthly_target: bFreq !== "once" ? amount : null,
      category: bCat,
      due_date: nextDue,
      due_day: dueDay,
      due: bFreq,
      is_monthly: bFreq === "monthly",
      kind: "bill",
    };
    const { error } = editingBillId
      ? await supabase
          .from("bills")
          .update(payload)
          .eq("id", editingBillId)
          .eq("user_id", userId)
      : await supabase.from("bills").insert(payload);
    setSaving(false);
    if (error) {
      playError();
      showMsg(error.message);
      return;
    }
    playWrite();
    showMsg(editingBillId ? "Bill updated." : "Bill saved.");
    resetForms();
    setShowAdd(false);
    const { data } = await supabase
      .from("bills")
      .select("*")
      .eq("user_id", userId)
      .order("due_date");
    setBills((data || []) as BillRow[]);
  }

  async function saveDebt() {
    if (!userId) return;
    if (!dName.trim()) {
      playError();
      showMsg("Enter a debt name.");
      return;
    }
    setSaving(true);
    const min = clampMoney(dMin) || null;
    const dueDay = getDueDay(dDue);
    const nextDue = resolveNextDueDate({
      frequency: dFreq,
      dueDate: dDue || null,
      dueDay,
    });
    const payload = {
      user_id: userId,
      name: dName.trim(),
      kind: dKind,
      balance: clampMoney(dBal),
      min_payment: min,
      monthly_min_payment: min,
      due_date: nextDue,
      due_day: dueDay,
      apr: dApr ? clampMoney(dApr) : null,
      is_monthly: dFreq === "monthly",
      note: `freq:${dFreq}`,
    };
    const { error } = editingDebtId
      ? await supabase
          .from("debts")
          .update(payload)
          .eq("id", editingDebtId)
          .eq("user_id", userId)
      : await supabase.from("debts").insert(payload);
    setSaving(false);
    if (error) {
      playError();
      showMsg(error.message);
      return;
    }
    playCoins();
    showMsg(editingDebtId ? "Debt updated." : "Debt saved.");
    resetForms();
    setShowAdd(false);
    const { data } = await supabase
      .from("debts")
      .select("*")
      .eq("user_id", userId)
      .order("due_date");
    setDebts((data || []) as DebtRow[]);
  }

  async function deleteBill(id: string) {
    if (!userId || !window.confirm("Delete this bill?")) return;
    const { error } = await supabase
      .from("bills")
      .delete()
      .eq("id", id)
      .eq("user_id", userId);
    if (error) {
      playError();
      showMsg(error.message);
      return;
    }
    playWrite();
    showMsg("Bill deleted.");
    setBills((prev) => prev.filter((b) => b.id !== id));
    setShowAdd(false);
  }

  async function deleteDebt(id: string) {
    if (!userId || !window.confirm("Delete this debt?")) return;
    const { error } = await supabase
      .from("debts")
      .delete()
      .eq("id", id)
      .eq("user_id", userId);
    if (error) {
      playError();
      showMsg(error.message);
      return;
    }
    playWrite();
    showMsg("Debt deleted.");
    setDebts((prev) => prev.filter((d) => d.id !== id));
    setShowAdd(false);
  }

  const monthStart = currentMonthStartISO();
  const ranked = useMemo(() => {
    const items: PriorityInput[] = [
      ...bills.map((b) => ({
        id: b.id,
        type: "bill" as const,
        name: b.name,
        amount: billAmount(b),
        due_date: b.due_date,
        due: b.due,
        due_day: b.due_day,
        category: b.category,
        kind: b.kind,
        focus: b.focus,
        is_paid_this_month: payments.some(
          (p) => p.bill_id === b.id && p.date_iso >= monthStart
        ),
      })),
      ...debts.map((d) => ({
        id: d.id,
        type: "debt" as const,
        name: d.name,
        amount: debtMin(d),
        balance: d.balance,
        due_date: d.due_date,
        due_day: d.due_day,
        apr: d.apr,
        focus: null,
        is_paid_this_month: payments.some(
          (p) => p.debt_id === d.id && p.date_iso >= monthStart
        ),
      })),
    ];
    return prioritizeMoneyItems(items);
  }, [bills, debts, payments, monthStart]);

  const list = ranked.filter((r) => r.item.type === activeTab);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-black">
        <p className="font-cinzel text-[#c9a84c]">Opening the post office…</p>
      </div>
    );
  }

  return (
    <main
      className="min-h-screen bg-black text-[#f5e6c8]"
      style={{ fontFamily: "EB Garamond, serif" }}
    >
      <section className="relative mx-auto max-w-5xl">
        <img src={POST_OFFICE_BG} alt="" className="block h-auto w-full" />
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
      </section>

      <section className="relative z-10 mx-auto -mt-6 max-w-5xl px-4 pb-24">
        <div
          className="rounded-3xl p-4 sm:p-5"
          style={{
            background:
              "linear-gradient(180deg, rgba(8,5,3,.94), rgba(0,0,0,.99))",
            border: "1px solid rgba(201,168,76,.35)",
          }}
        >
          <h1 className="mb-4 text-center font-cinzel text-3xl font-bold text-[#f5e6c8]">
            Post Office of Debts & Bills
          </h1>

          <div className="mb-4 grid grid-cols-2 gap-3">
            {(["bill", "debt"] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => {
                  setActiveTab(tab);
                  setShowAdd(false);
                }}
                className="rounded-xl py-3 font-cinzel text-xl font-bold"
              style={{
                  background:
                    activeTab === tab
                      ? "linear-gradient(180deg, rgba(201,168,76,.42), rgba(70,40,10,.45))"
                      : "rgba(0,0,0,.45)",
                  border:
                    activeTab === tab
                      ? "1px solid rgba(251,191,36,.85)"
                      : "1px solid rgba(201,168,76,.25)",
                  color: activeTab === tab ? "#f5e6c8" : "#c9a84c",
                }}
              >
                {tab === "bill" ? "📋 Bills" : "💳 Debts"}
              </button>
            ))}
          </div>

          <button
            onClick={() => {
              resetForms();
              setShowAdd(true);
            }}
            className="mb-4 w-full rounded-xl py-3 font-cinzel font-bold"
            style={{ background: "#c9a84c", color: "#1a0f0a" }}
          >
            + Add {activeTab === "bill" ? "Bill" : "Debt"}
          </button>

          {message && (
            <p className="mb-3 rounded-lg bg-black/50 p-3 text-center text-sm">
              {message}
            </p>
          )}

          {showAdd && (
            <div
              className="mb-5 rounded-2xl p-4"
              style={{
                background: "rgba(15,8,4,.9)",
                border: "1px solid rgba(201,168,76,.35)",
              }}
            >
              <div className="mb-3 flex items-center justify-between">
                <h3 className="font-cinzel text-xl font-bold text-[#c9a84c]">
                  {activeTab === "bill"
                    ? editingBillId
                      ? "Edit Bill"
                      : "Add Bill"
                    : editingDebtId
                      ? "Edit Debt"
                      : "Add Debt"}
                </h3>
                <button
                  onClick={() => {
                    setShowAdd(false);
                    resetForms();
                  }}
                  className="rounded-lg px-3 py-2 text-sm"
                  style={{ border: "1px solid rgba(201,168,76,.45)" }}
                >
                  Cancel
                </button>
              </div>

              <BillDebtScanPanel
                mode={activeTab}
                onApplyBill={(bill) => {
                  if (bill.name) setBName(bill.name);
                  if (bill.amount != null) setBAmt(String(bill.amount));
                  if (bill.category) setBCat(bill.category);
                  if (bill.dueDate) setBDue(bill.dueDate);
                  if (bill.frequency) setBFreq(bill.frequency);
                  setActiveTab("bill");
                }}
                onApplyDebt={(debt) => {
                  if (debt.name) setDName(debt.name);
                  if (debt.balance != null) setDBal(String(debt.balance));
                  if (debt.minPayment != null) setDMin(String(debt.minPayment));
                  if (debt.dueDate) setDDue(debt.dueDate);
                  if (debt.apr != null) setDApr(String(debt.apr));
                  setActiveTab("debt");
                }}
              />

              {activeTab === "bill" ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Bill Name" value={bName} onChange={setBName} />
                  <Field label="Amount" value={bAmt} onChange={setBAmt} type="number" />
                  <label className="block text-sm">
                    <span className="text-[#c9a84c]">Category</span>
                    <select
                      value={bCat}
                      onChange={(e) => setBCat(e.target.value)}
                      className="mt-1 w-full rounded-lg px-3 py-2 text-black"
                    >
                      {BILL_CATS.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Field label="Due Date" value={bDue} onChange={setBDue} type="date" />
                  <label className="block text-sm sm:col-span-2">
                    <span className="text-[#c9a84c]">How often</span>
                    <select
                      value={bFreq}
                      onChange={(e) => setBFreq(e.target.value as PayFrequency)}
                      className="mt-1 w-full rounded-lg px-3 py-2 text-black"
                    >
                      <option value="monthly">Monthly (same day each month)</option>
                      <option value="biweekly">Biweekly (every 14 days)</option>
                      <option value="once">One time</option>
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-2 sm:col-span-2">
                    <button
                      onClick={() => void saveBill()}
                      disabled={saving}
                      className="rounded-xl bg-green-800 py-3 font-bold disabled:opacity-50"
                    >
                      {saving ? "Saving…" : editingBillId ? "Update" : "Save Bill"}
                    </button>
                    {editingBillId && (
                      <button
                        onClick={() => void deleteBill(editingBillId)}
                        className="rounded-xl bg-red-900 py-3 font-bold"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Debt Name" value={dName} onChange={setDName} />
                  <Field label="Balance" value={dBal} onChange={setDBal} type="number" />
                  <Field label="Min Payment" value={dMin} onChange={setDMin} type="number" />
                  <Field label="APR %" value={dApr} onChange={setDApr} type="number" />
                  <Field label="Due Date" value={dDue} onChange={setDDue} type="date" />
                  <label className="block text-sm">
                    <span className="text-[#c9a84c]">Type</span>
                    <select
                      value={dKind}
                      onChange={(e) => setDKind(e.target.value as "credit" | "loan")}
                      className="mt-1 w-full rounded-lg px-3 py-2 text-black"
                    >
                      <option value="credit">Credit</option>
                      <option value="loan">Loan</option>
                    </select>
                  </label>
                  <label className="block text-sm sm:col-span-2">
                    <span className="text-[#c9a84c]">How often</span>
                    <select
                      value={dFreq}
                      onChange={(e) => setDFreq(e.target.value as PayFrequency)}
                      className="mt-1 w-full rounded-lg px-3 py-2 text-black"
                    >
                      <option value="monthly">Monthly</option>
                      <option value="biweekly">Biweekly</option>
                      <option value="once">One time</option>
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-2 sm:col-span-2">
                    <button
                      onClick={() => void saveDebt()}
                      disabled={saving}
                      className="rounded-xl bg-green-800 py-3 font-bold disabled:opacity-50"
                    >
                      {saving ? "Saving…" : editingDebtId ? "Update" : "Save Debt"}
                    </button>
                    {editingDebtId && (
                      <button
                        onClick={() => void deleteDebt(editingDebtId)}
                        className="rounded-xl bg-red-900 py-3 font-bold"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="space-y-3">
            {list.length === 0 && (
              <p className="text-center text-sm text-[#9a7d5a]">
                No {activeTab === "bill" ? "bills" : "debts"} yet.
              </p>
            )}
            {list.map((row) => {
              const isBill = row.item.type === "bill";
              const bill = isBill ? bills.find((b) => b.id === row.item.id) : null;
              const debt = !isBill ? debts.find((d) => d.id === row.item.id) : null;
              return (
                <button
                  key={row.item.id}
                  type="button"
                  onClick={() => {
                    if (bill) {
                      setActiveTab("bill");
                      setEditingBillId(bill.id);
                      setBName(bill.name || "");
                      setBAmt(String(billAmount(bill) || ""));
                      setBCat(bill.category || "household");
                      setBDue(bill.due_date || "");
                      const note = (bill.due || "").toLowerCase();
                      setBFreq(
                        note.includes("biweekly")
                          ? "biweekly"
                          : bill.is_monthly
                            ? "monthly"
                            : "once"
                      );
                      setShowAdd(true);
                    }
                    if (debt) {
                      setActiveTab("debt");
                      setEditingDebtId(debt.id);
                      setDName(debt.name || "");
                      setDBal(String(clampMoney(debt.balance) || ""));
                      setDMin(String(debtMin(debt) || ""));
                      setDKind(debt.kind || "credit");
                      setDDue(debt.due_date || "");
                      setDApr(String(clampMoney(debt.apr) || ""));
                      setDFreq(
                        String(debt.note || "")
                          .toLowerCase()
                          .includes("biweekly")
                          ? "biweekly"
                          : debt.is_monthly === false
                            ? "biweekly"
                            : "monthly"
                      );
                      setShowAdd(true);
                    }
                  }}
                  className="w-full rounded-2xl p-4 text-left"
                  style={{
                    background: "rgba(0,0,0,.55)",
                    border: "1px solid rgba(201,168,76,.28)",
                  }}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-cinzel text-lg font-bold text-[#f5e6c8]">
                        {row.item.name}
                      </p>
                      <p className="text-sm text-[#9a7d5a]">
                        {dueLabel(row.resolvedDueDate)}
                        {isBill && bill?.due ? ` · ${bill.due}` : ""}
                        {!isBill && debt?.note?.includes("freq:")
                          ? ` · ${debt.note.replace("freq:", "")}`
                          : ""}
                      </p>
                    </div>
                    <p className="font-cinzel text-xl font-bold text-[#c9a84c]">
                      ${row.amount.toFixed(2)}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </main>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
}) {
  return (
    <label className="block text-sm">
      <span className="text-[#c9a84c]">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg px-3 py-2 text-black"
      />
    </label>
  );
}
