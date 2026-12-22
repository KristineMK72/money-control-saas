"use client";

import { useState } from "react";
import PaperScrollScanner from "@/components/PaperScrollScanner";
import {
  scanBillImage,
  type ParsedBill,
  type ParsedDebt,
} from "@/lib/money/billOcr";

type Props = {
  mode: "bill" | "debt";
  onApplyBill: (bill: ParsedBill) => void;
  onApplyDebt: (debt: ParsedDebt) => void;
};

export default function BillDebtScanPanel({ mode, onApplyBill, onApplyDebt }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [bills, setBills] = useState<ParsedBill[]>([]);
  const [debt, setDebt] = useState<ParsedDebt | null>(null);
  const [rawHint, setRawHint] = useState("");

  async function handleScan() {
    if (!file) return;
    setBusy(true);
    setError("");
    setBills([]);
    setDebt(null);
    setRawHint("");

    try {
      const result = await scanBillImage(file);
      setBills(result.bills);
      setDebt(result.debt);
      setRawHint(
        result.text
          ? `Read ${result.text.split(/\n/).filter(Boolean).length} lines · confidence ${Math.round(
              result.confidence * 100
            )}%`
          : "No text found — try a clearer photo."
      );

      if (mode === "bill" && result.bills[0]) {
        onApplyBill(result.bills[0]);
      }
      if (mode === "debt" && result.debt) {
        onApplyDebt(result.debt);
      }

      if (
        (mode === "bill" && !result.bills.length) ||
        (mode === "debt" && !result.debt?.name && !result.debt?.balance)
      ) {
        setError(
          "Ben could not pick clear numbers. Fill the form manually or try another photo."
        );
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Scanner failed on that image."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-4 space-y-3">
      <PaperScrollScanner
        title={mode === "bill" ? "Scan a bill" : "Scan a debt statement"}
        description={
          mode === "bill"
            ? "Upload a bill PDF screenshot, statement, or photo. Ben fills name, amount, and due date — you approve before saving."
            : "Upload a credit or loan screenshot. Ben drafts balance, minimum, APR, and due date."
        }
        file={file}
        busy={busy}
        accept="image/*,application/pdf"
        actionLabel="Scan with Ben"
        busyLabel="Ben is reading the paper…"
        onFileChange={setFile}
        onScan={() => void handleScan()}
      />

      {rawHint && (
        <p className="text-center text-xs text-[#9a7d5a]">{rawHint}</p>
      )}
      {error && (
        <p className="text-center text-xs text-[#f87171]">{error}</p>
      )}

      {mode === "bill" && bills.length > 1 && (
        <div className="space-y-2">
          <p className="text-xs font-cinzel uppercase tracking-widest text-[#c9a84c]">
            Multiple lines found — tap one to fill the form
          </p>
          {bills.map((bill, i) => (
            <button
              key={`${bill.name}-${bill.amount}-${i}`}
              type="button"
              onClick={() => onApplyBill(bill)}
              className="w-full rounded-xl px-3 py-2 text-left text-sm"
              style={{
                background: "rgba(201,168,76,.1)",
                border: "1px solid rgba(201,168,76,.3)",
              }}
            >
              <span className="font-bold text-[#f5e6c8]">
                {bill.name || "Bill"}
              </span>
              {bill.amount != null && (
                <span className="ml-2 text-[#c9a84c]">
                  ${bill.amount.toFixed(2)}
                </span>
              )}
              {bill.dueDate && (
                <span className="ml-2 text-xs text-[#9a7d5a]">
                  due {bill.dueDate}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
