import { clampMoney } from "@/lib/money/math";
import { todayLocalISO } from "@/lib/money/dates";
import { ocrImageFile, parseTransactionsScreenshot } from "@/lib/money/receiptOcr";

export type ScanIncomeRow = {
  source_name: string;
  amount: number;
  date_iso: string;
  selected: boolean;
};

export async function scanIncomeFromFile(
  imageFile: File,
  fallbackDate: string
): Promise<{ rows: ScanIncomeRow[]; error?: string }> {
  try {
    const { text } = await ocrImageFile(imageFile);
    const parsed = parseTransactionsScreenshot(text);
    const incomeKeywords =
      /doordash|dasher|uber|lyft|instacart|spark|favor|grubhub|payroll|direct deposit|deposit|payout|earnings|tips?|wages|salary|refund|venmo|cash app|zelle|stripe|paypal/i;

    const preferred = parsed.filter(
      (row) =>
        row.direction === "credit" ||
        incomeKeywords.test(row.merchant) ||
        incomeKeywords.test(text)
    );
    const pool = preferred.length > 0 ? preferred : parsed;

    const incomeRows = pool
      .map((row) => ({
        source_name: (row.merchant || "Income").slice(0, 120),
        amount: Math.abs(clampMoney(row.amount)),
        date_iso:
          row.dateText && /^\d{4}-\d{2}-\d{2}$/.test(row.dateText)
            ? row.dateText
            : fallbackDate || todayLocalISO(),
        selected: true,
      }))
      .filter((row) => row.amount > 0 && Number.isFinite(row.amount));

    const seen = new Set<string>();
    const unique = incomeRows.filter((row) => {
      const key = `${row.source_name}|${row.amount}|${row.date_iso}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    if (unique.length === 0) {
      return {
        rows: [],
        error:
          "No clear income lines found. Try a clearer screenshot, or enter it manually.",
      };
    }

    return { rows: unique };
  } catch (error) {
    console.error(error);
    return {
      rows: [],
      error: "Scanner had trouble reading that image. Manual entry still works.",
    };
  }
}

export function buildIncomeInsertPayload(
  userId: string,
  rows: ScanIncomeRow[]
) {
  return rows
    .filter((row) => row.selected)
    .map((row) => ({
      user_id: userId,
      source_name: (row.source_name || "Income").trim() || "Income",
      amount: Math.abs(clampMoney(row.amount)),
      date_iso:
        row.date_iso && /^\d{4}-\d{2}-\d{2}$/.test(row.date_iso)
          ? row.date_iso
          : todayLocalISO(),
      note: "Imported from scanner",
      allocations: {},
    }))
    .filter((row) => row.amount > 0);
}
