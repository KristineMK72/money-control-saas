"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import BenBubble from "@/components/BenBubble";
import PaperScrollScanner from "@/components/PaperScrollScanner";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { money, addMoney, clampMoney } from "@/lib/money/math";
import { todayLocalISO, currentMonthStartISO } from "@/lib/money/dates";
import { playCoins, playError } from "@/lib/sounds";
import {
  scanIncomeFromFile,
  buildIncomeInsertPayload,
} from "@/lib/money/incomeScan";

const BANK_BG = "/A6548019-9D0C-4955-B334-4AB5F77E4345.png";

type IncomeEntry = {
  id: string;
  user_id: string;
  source_name: string;
  amount: number | string | null;
  date_iso: string;
  note: string | null;
  created_at: string;
};

type Drawer = "record" | "scan" | null;

function entryDate(entry: IncomeEntry) {
  return (entry.date_iso || entry.created_at || "").slice(0, 10);
}

function monthPrefix(date: string) {
  return date.slice(0, 7);
}

export default function IncomePageClient() {
  const router = useRouter();
  const [supabase] = useState(() => createSupabaseBrowserClient());

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [entries, setEntries] = useState<IncomeEntry[]>([]);
  const [drawer, setDrawer] = useState<Drawer>("scan");

  const [amount, setAmount] = useState("");
  const [source, setSource] = useState("");
  const [date, setDate] = useState(todayLocalISO());

  const [imageFile, setImageFile] = useState<File | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanRows, setScanRows] = useState<
    {
      source_name: string;
      amount: number;
      date_iso: string;
      selected: boolean;
    }[]
  >([]);

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadData() {
    setLoading(true);
    setMessage("");

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setLoading(false);
      return;
    }

    setUserId(user.id);

    const { data, error } = await supabase
      .from("income_entries")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });

    if (error) setMessage(error.message);
    setEntries((data || []) as IncomeEntry[]);
    setLoading(false);
  }

  function showMsg(text: string) {
    setMessage(text);
    setTimeout(() => setMessage(""), 6000);
  }

  async function handleScanIncome() {
    if (!imageFile) {
      showMsg("Choose an income screenshot or deposit proof first.");
      return;
    }

    setScanning(true);
    showMsg("Ben is reading every income line…");

    const result = await scanIncomeFromFile(imageFile, date || todayLocalISO());
    setScanning(false);

    if (result.error || result.rows.length === 0) {
      showMsg(result.error || "No clear income lines found.");
      setDrawer("record");
      return;
    }

    setScanRows(result.rows);
    setDrawer("scan");
    const selectedCount = result.rows.filter((r) => r.selected).length;
    showMsg(
      result.ocrHint ||
        `Ben found ${result.rows.length} line${result.rows.length === 1 ? "" : "s"} (${selectedCount} selected). Review, then Save.`
    );
  }

  async function importScannedIncome() {
    if (!userId) {
      showMsg("Not signed in.");
      return;
    }

    const payload = buildIncomeInsertPayload(userId, scanRows);

    if (payload.length === 0) {
      showMsg("Select at least one income line with a valid amount.");
      return;
    }

    setSaving(true);
    const { error } = await supabase.from("income_entries").insert(payload);
    setSaving(false);

    if (error) {
      playError();
      showMsg(error.message || "Could not save scanned income.");
      return;
    }

    playCoins();
    setScanRows([]);
    setImageFile(null);
    showMsg(
      `${payload.length} income line${payload.length === 1 ? "" : "s"} saved to the ledger.`
    );
    await loadData();
  }

  async function handleAddIncome() {
    const amt = clampMoney(amount);
    if (amt <= 0) {
      playError();
      showMsg("Enter a valid income amount.");
      return;
    }
    if (!source.trim()) {
      playError();
      showMsg("Enter who paid you or the income source.");
      return;
    }
    if (!userId) {
      playError();
      showMsg("Not signed in.");
      return;
    }

    setSaving(true);
    const { error } = await supabase.from("income_entries").insert({
      user_id: userId,
      source_name: source.trim(),
      amount: amt,
      date_iso: date || todayLocalISO(),
      note: null,
      allocations: {},
    });
    setSaving(false);

    if (error) {
      playError();
      showMsg(error.message);
      return;
    }

    playCoins();
    setAmount("");
    setSource("");
    showMsg("Income recorded in Franklin's ledger.");
    await loadData();
  }

  const thisMonth = monthPrefix(currentMonthStartISO());
  const thisMonthEntries = useMemo(
    () => entries.filter((entry) => monthPrefix(entryDate(entry)) === thisMonth),
    [entries, thisMonth]
  );
  const thisMonthTotal = useMemo(
    () => addMoney(thisMonthEntries.map((entry) => entry.amount)),
    [thisMonthEntries]
  );

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-black text-[#c9a84c]">
        Opening the bank…
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-black text-[#f5e6c8]" style={{ fontFamily: "EB Garamond, serif" }}>
      <section className="relative mx-auto max-w-5xl">
        <img src={BANK_BG} alt="Bank" className="block h-auto w-full" />
        <button
          type="button"
          onClick={() => router.push("/world")}
          className="absolute left-4 top-4 rounded-full px-4 py-2 text-sm"
          style={{ background: "rgba(0,0,0,.72)", border: "1px solid rgba(201,168,76,.45)" }}
        >
          ← Back to Town
        </button>
      </section>

      <section className="relative z-10 mx-auto -mt-6 max-w-5xl px-4 pb-28">
        <div
          className="rounded-3xl p-4 sm:p-6"
          style={{
            background: "rgba(8,5,3,0.92)",
            border: "1px solid rgba(201,168,76,0.38)",
          }}
        >
          <div className="mb-4 text-center">
            <p className="font-cinzel text-xs uppercase tracking-[0.35em] text-[#c9a84c]">Franklin's Bank</p>
            <h1 className="font-cinzel text-3xl font-bold text-[#f5e6c8]">Income</h1>
            <p className="mt-1 text-sm text-[#d6c09a]">This month: {money(thisMonthTotal)}</p>
          </div>

          {message && (
            <div
              className="mb-4 rounded-xl px-4 py-3 text-center text-sm text-[#c9a84c]"
              style={{ background: "rgba(201,168,76,.12)", border: "1px solid rgba(201,168,76,.35)" }}
            >
              ✦ {message}
            </div>
          )}

          <div className="mb-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setDrawer("scan")}
              className="rounded-xl py-3 font-cinzel font-bold"
              style={{
                background: drawer === "scan" ? "#c9a84c" : "rgba(107,68,35,.2)",
                color: drawer === "scan" ? "#1a0f0a" : "#c9a84c",
              }}
            >
              📸 Scan Deposit
            </button>
            <button
              type="button"
              onClick={() => setDrawer("record")}
              className="rounded-xl py-3 font-cinzel font-bold"
              style={{
                background: drawer === "record" ? "#c9a84c" : "rgba(107,68,35,.2)",
                color: drawer === "record" ? "#1a0f0a" : "#c9a84c",
              }}
            >
              Record Income
            </button>
          </div>

          {drawer === "scan" && (
            <div className="space-y-4">
              <PaperScrollScanner
                title="Scan Income Proof"
                description="ADP paystubs prefer net / take-home pay over gross. Deposit screenshots can import multiple lines."
                file={imageFile}
                busy={scanning}
                onFileChange={setImageFile}
                onScan={() => void handleScanIncome()}
              />

              {scanRows.length > 0 && (
                <div className="grid gap-2">
                  <p className="text-xs text-[#d6c09a]">
                    For ADP: use the net / take-home line. Gross is left unchecked when both appear. Edit amounts before saving.
                  </p>
                  {scanRows.map((row, index) => (
                    <div
                      key={index}
                      className="rounded-xl px-3 py-3"
                      style={{
                        background: "rgba(255,255,255,.04)",
                        border: "1px solid rgba(201,168,76,.18)",
                      }}
                    >
                      <div className="mb-2 flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={(e) =>
                            setScanRows((prev) =>
                              prev.map((item, i) =>
                                i === index ? { ...item, selected: e.target.checked } : item
                              )
                            )
                          }
                        />
                        <input
                          value={row.source_name}
                          onChange={(e) =>
                            setScanRows((prev) =>
                              prev.map((item, i) =>
                                i === index ? { ...item, source_name: e.target.value } : item
                              )
                            )
                          }
                          className="flex-1 rounded-lg bg-[#f5e6c8] px-2 py-1 text-sm text-[#2d1810]"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={row.amount}
                          onChange={(e) =>
                            setScanRows((prev) =>
                              prev.map((item, i) =>
                                i === index
                                  ? { ...item, amount: Number(e.target.value) || 0 }
                                  : item
                              )
                            )
                          }
                          className="rounded-lg bg-[#f5e6c8] px-2 py-1 text-sm text-[#2d1810]"
                        />
                        <input
                          type="date"
                          value={row.date_iso}
                          onChange={(e) =>
                            setScanRows((prev) =>
                              prev.map((item, i) =>
                                i === index ? { ...item, date_iso: e.target.value } : item
                              )
                            )
                          }
                          className="rounded-lg bg-[#f5e6c8] px-2 py-1 text-sm text-[#2d1810]"
                        />
                      </div>
                    </div>
                  ))}

                  <button
                    type="button"
                    onClick={() => void importScannedIncome()}
                    disabled={saving}
                    className="mt-2 rounded-xl bg-green-800 py-3 font-bold disabled:opacity-50"
                  >
                    {saving ? "Saving…" : "Save Selected Income"}
                  </button>
                </div>
              )}
            </div>
          )}

          {drawer === "record" && (
            <div className="space-y-3">
              <input
                value={source}
                onChange={(e) => setSource(e.target.value)}
                placeholder="Who paid you / source"
                className="w-full rounded-xl bg-[#f5e6c8] px-3 py-3 text-[#2d1810]"
              />
              <input
                type="number"
                step="0.01"
                min="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="Amount (take-home / net)"
                className="w-full rounded-xl bg-[#f5e6c8] px-3 py-3 text-[#2d1810]"
              />
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-xl bg-[#f5e6c8] px-3 py-3 text-[#2d1810]"
              />
              <button
                type="button"
                onClick={() => void handleAddIncome()}
                disabled={saving}
                className="w-full rounded-xl bg-green-800 py-3 font-bold disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save Income"}
              </button>
            </div>
          )}

          <div className="mt-6">
            <h2 className="mb-3 font-cinzel text-lg font-bold text-[#c9a84c]">Recent income</h2>
            <div className="grid gap-2">
              {entries.slice(0, 20).map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between rounded-xl px-4 py-3"
                  style={{
                    background: "rgba(255,255,255,.04)",
                    border: "1px solid rgba(201,168,76,.15)",
                  }}
                >
                  <div>
                    <p className="font-bold">{entry.source_name}</p>
                    <p className="text-xs text-[#9a7d5a]">{entryDate(entry)}</p>
                  </div>
                  <strong className="text-[#4ade80]">{money(entry.amount)}</strong>
                </div>
              ))}
              {entries.length === 0 && (
                <p className="text-center text-sm text-[#9a7d5a]">No income entries yet.</p>
              )}
            </div>
          </div>

          <div className="mt-6">
            <BenBubble message="For ADP, Ben looks for Net Pay / take-home first—not gross. Check the amount before you save." />
          </div>
        </div>
      </section>
    </main>
  );
}
