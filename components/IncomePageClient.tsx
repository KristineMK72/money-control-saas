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
  const [messageIsError, setMessageIsError] = useState(false);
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
      hours?: number | null;
    }[]
  >([]);

  useEffect(() => {
    void loadData({ quiet: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadData(opts?: { quiet?: boolean }) {
    const quiet = opts?.quiet === true;
    if (!quiet) {
      setLoading(true);
      setMessage("");
      setMessageIsError(false);
    }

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
      .select("id, user_id, source_name, amount, date_iso, note, created_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });

    if (error && !quiet) {
      setMessageIsError(true);
      setMessage(error.message);
    }
    setEntries((data || []) as IncomeEntry[]);
    setLoading(false);
  }

  function showMsg(text: string, isError = false) {
    setMessageIsError(isError);
    setMessage(text);
    window.setTimeout(() => setMessage(""), isError ? 20000 : 8000);
  }

  async function handleScanIncome() {
    if (!imageFile) {
      showMsg("Choose an income screenshot or deposit proof first.", true);
      return;
    }

    setScanning(true);
    showMsg("Ben is reading every income line…");

    const result = await scanIncomeFromFile(imageFile, date || todayLocalISO());
    setScanning(false);

    if (result.error || result.rows.length === 0) {
      showMsg(result.error || "No clear income lines found.", true);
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
    setSaving(true);

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setSaving(false);
      showMsg("Not signed in. Refresh and sign in again.", true);
      return;
    }

    setUserId(user.id);

    let rows = scanRows;
    const selected = rows.filter((r) => r.selected && clampMoney(r.amount) > 0);
    if (selected.length === 0) {
      const positive = rows.filter((r) => clampMoney(r.amount) > 0);
      if (positive.length === 1) {
        rows = rows.map((r) =>
          clampMoney(r.amount) > 0 ? { ...r, selected: true } : r
        );
        setScanRows(rows);
      }
    }

    const payload = buildIncomeInsertPayload(user.id, rows);

    if (payload.length === 0) {
      setSaving(false);
      showMsg(
        "Nothing to save. Check at least one line and make sure the amount is greater than 0.",
        true
      );
      return;
    }

    let { error } = await supabase.from("income_entries").insert(payload);

    if (error && /allocations/i.test(error.message || "")) {
      const withAlloc = payload.map((row) => ({ ...row, allocations: {} }));
      ({ error } = await supabase.from("income_entries").insert(withAlloc));
    }

    if (error) {
      const failures: string[] = [];
      let saved = 0;
      for (const row of payload) {
        const attempt = await supabase.from("income_entries").insert(row);
        if (attempt.error) {
          const retry = await supabase
            .from("income_entries")
            .insert({ ...row, allocations: {} });
          if (retry.error) {
            failures.push(
              `${row.source_name} $${row.amount}: ${retry.error.message}`
            );
          } else {
            saved += 1;
          }
        } else {
          saved += 1;
        }
      }

      setSaving(false);

      if (saved === 0) {
        playError();
        showMsg(
          failures[0] || error.message || "Could not save income.",
          true
        );
        return;
      }

      playCoins();
      setScanRows([]);
      setImageFile(null);
      showMsg(
        saved < payload.length
          ? `Saved ${saved} of ${payload.length}. ${failures[0] || ""}`
          : `${saved} income line${saved === 1 ? "" : "s"} saved.`
      );
      await loadData({ quiet: true });
      return;
    }

    setSaving(false);
    playCoins();
    setScanRows([]);
    setImageFile(null);
    showMsg(
      `${payload.length} income line${payload.length === 1 ? "" : "s"} saved to the ledger.`
    );
    await loadData({ quiet: true });
  }

  async function handleAddIncome() {
    const amt = clampMoney(amount);
    if (amt <= 0) {
      playError();
      showMsg("Enter a valid income amount.", true);
      return;
    }
    if (!source.trim()) {
      playError();
      showMsg("Enter who paid you or the income source.", true);
      return;
    }

    setSaving(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      setSaving(false);
      playError();
      showMsg("Not signed in.", true);
      return;
    }

    const row = {
      user_id: user.id,
      source_name: source.trim(),
      amount: amt,
      date_iso: date || todayLocalISO(),
      note: null as string | null,
    };

    let { error } = await supabase.from("income_entries").insert(row);
    if (error && /allocations/i.test(error.message || "")) {
      ({ error } = await supabase
        .from("income_entries")
        .insert({ ...row, allocations: {} }));
    }

    setSaving(false);

    if (error) {
      playError();
      showMsg(error.message, true);
      return;
    }

    playCoins();
    setAmount("");
    setSource("");
    showMsg("Income recorded in Franklin's ledger.");
    await loadData({ quiet: true });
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
              className="mb-4 rounded-xl px-4 py-3 text-center text-sm"
              style={{
                background: messageIsError
                  ? "rgba(248,113,113,.12)"
                  : "rgba(201,168,76,.12)",
                border: messageIsError
                  ? "1px solid rgba(248,113,113,.45)"
                  : "1px solid rgba(201,168,76,.35)",
                color: messageIsError ? "#fca5a5" : "#c9a84c",
              }}
            >
              {messageIsError ? "⚠ " : "✦ "}{message}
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
                description="ADP Statements list: imports each paycheck take-home + hours. Uncheck any you skip, then Save."
                file={imageFile}
                busy={scanning}
                onFileChange={setImageFile}
                onScan={() => void handleScanIncome()}
              />

              {scanRows.length > 0 && (
                <div className="grid gap-2">
                  <p className="text-xs text-[#d6c09a]">
                    Take-home is the amount saved. Hours go in the note. Gross is not imported from the list view.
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
                      <div className="grid grid-cols-3 gap-2">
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
                          placeholder="Take-home $"
                        />
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={row.hours ?? ""}
                          onChange={(e) =>
                            setScanRows((prev) =>
                              prev.map((item, i) =>
                                i === index
                                  ? {
                                      ...item,
                                      hours:
                                        e.target.value === ""
                                          ? null
                                          : Number(e.target.value) || 0,
                                    }
                                  : item
                              )
                            )
                          }
                          className="rounded-lg bg-[#f5e6c8] px-2 py-1 text-sm text-[#2d1810]"
                          placeholder="Hours"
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
                    <p className="text-xs text-[#9a7d5a]">
                      {entryDate(entry)}
                      {entry.note ? ` · ${entry.note}` : ""}
                    </p>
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
            <BenBubble message="ADP Statements list: each row is take-home pay for that date. Hours are saved in the note. Uncheck paychecks you do not want, then Save Selected Income." />
          </div>
        </div>
      </section>
    </main>
  );
}
