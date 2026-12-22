import { clampMoney } from "@/lib/money/math";
import { todayLocalISO } from "@/lib/money/dates";
import { ocrImageFile, parseTransactionsScreenshot } from "@/lib/money/receiptOcr";

export type ScanIncomeRow = {
  source_name: string;
  amount: number;
  date_iso: string;
  selected: boolean;
};

const NET_LABEL =
  /net\s*pay|net\s*earnings|take[\s-]*home|direct\s*deposit|net\s*amount|amount\s*deposited|paid\s*to\s*you|you\s*(received|were\s*paid)|deposit\s*amount|net\s*check/i;

const GROSS_LABEL =
  /gross\s*pay|gross\s*earnings|gross\s*wages|total\s*earnings|current\s*gross|ytd\s*gross|gross\s*income/i;

const GROSS_NAME =
  /\bgross\b|total\s*earnings|ytd/i;

const NET_NAME =
  /net\s*pay|take[\s-]*home|direct\s*deposit|net\b/i;

function parseMoneyNearLabel(text: string, labelRe: RegExp): number | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!labelRe.test(line)) continue;

    // Amount on same line after the label
    const same = line.match(
      /\$?\s*(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d{2}))?/
    );
    if (same) {
      const dollars = same[1].replace(/,/g, "");
      const cents = same[2] ?? "00";
      const n = Number(`${dollars}.${cents}`);
      if (Number.isFinite(n) && n > 0) return n;
    }

    // Amount on the next 1–2 lines (common ADP layout)
    for (let j = i + 1; j <= Math.min(i + 2, lines.length - 1); j++) {
      const m = lines[j].match(
        /\$?\s*(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d{2}))?/
      );
      if (!m) continue;
      const dollars = m[1].replace(/,/g, "");
      const cents = m[2] ?? "00";
      const n = Number(`${dollars}.${cents}`);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }

  return null;
}

function looksLikePaystub(text: string): boolean {
  const t = text.toLowerCase();
  return (
    t.includes("adp") ||
    t.includes("paystub") ||
    t.includes("pay stub") ||
    t.includes("net pay") ||
    t.includes("gross pay") ||
    t.includes("take home") ||
    t.includes("take-home") ||
    t.includes("earnings statement") ||
    t.includes("paycheck") ||
    (t.includes("gross") && t.includes("net"))
  );
}

function pickPaystubRows(
  text: string,
  fallbackDate: string
): ScanIncomeRow[] | null {
  if (!looksLikePaystub(text)) return null;

  const net = parseMoneyNearLabel(text, NET_LABEL);
  const gross = parseMoneyNearLabel(text, GROSS_LABEL);

  // Prefer net / take-home when we found it
  if (net && net > 0) {
    // If we also found gross and net looks wrong (net > gross), still keep net if labeled
    return [
      {
        source_name: "Take-home pay (net)",
        amount: clampMoney(net),
        date_iso: fallbackDate || todayLocalISO(),
        selected: true,
      },
    ];
  }

  // Fall through so generic parser can try; mark gross lines for de-selection later
  if (gross && gross > 0) {
    return [
      {
        source_name: "Gross pay (edit to net if needed)",
        amount: clampMoney(gross),
        date_iso: fallbackDate || todayLocalISO(),
        selected: false,
      },
    ];
  }

  return null;
}

export async function scanIncomeFromFile(
  imageFile: File,
  fallbackDate: string
): Promise<{ rows: ScanIncomeRow[]; error?: string; ocrHint?: string }> {
  try {
    const { text } = await ocrImageFile(imageFile);

    // ADP / paystub path: prefer take-home over gross
    const paystubRows = pickPaystubRows(text, fallbackDate);
    if (paystubRows && paystubRows.some((r) => r.selected && r.amount > 0)) {
      return {
        rows: paystubRows,
        ocrHint: "Detected a paystub — using net / take-home pay when labeled.",
      };
    }

    const parsed = parseTransactionsScreenshot(text);
    const incomeKeywords =
      /doordash|dasher|uber|lyft|instacart|spark|favor|grubhub|payroll|direct deposit|deposit|payout|earnings|tips?|wages|salary|refund|venmo|cash app|zelle|stripe|paypal|adp|net pay|take[\s-]*home/i;

    const preferred = parsed.filter(
      (row) =>
        row.direction === "credit" ||
        incomeKeywords.test(row.merchant) ||
        incomeKeywords.test(text)
    );
    const pool = preferred.length > 0 ? preferred : parsed;

    const incomeRows = pool
      .map((row) => {
        const name = (row.merchant || "Income").slice(0, 120);
        const isGross = GROSS_NAME.test(name) || GROSS_LABEL.test(name);
        const isNet = NET_NAME.test(name) || NET_LABEL.test(name);
        return {
          source_name: isNet
            ? name.match(NET_NAME)
              ? name
              : "Take-home pay (net)"
            : isGross
              ? `${name} (gross)`
              : name,
          amount: Math.abs(clampMoney(row.amount)),
          date_iso:
            row.dateText && /^\d{4}-\d{2}-\d{2}$/.test(row.dateText)
              ? row.dateText
              : fallbackDate || todayLocalISO(),
          // Prefer net lines; leave gross unchecked by default
          selected: isGross ? false : true,
        };
      })
      .filter((row) => row.amount > 0 && Number.isFinite(row.amount));

    // If both gross and net-looking rows exist, keep only net selected
    const hasNet = incomeRows.some(
      (r) => NET_NAME.test(r.source_name) || /take-home|net pay/i.test(r.source_name)
    );
    const adjusted = hasNet
      ? incomeRows.map((r) => ({
          ...r,
          selected:
            NET_NAME.test(r.source_name) ||
            /take-home|net pay/i.test(r.source_name)
              ? true
              : GROSS_NAME.test(r.source_name) || /\(gross\)/i.test(r.source_name)
                ? false
                : r.selected,
        }))
      : incomeRows;

    const seen = new Set<string>();
    const unique = adjusted.filter((row) => {
      const key = `${row.source_name}|${row.amount}|${row.date_iso}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    // If paystub path only found unchecked gross, still return it so user can edit
    if (unique.length === 0 && paystubRows && paystubRows.length > 0) {
      return {
        rows: paystubRows,
        ocrHint:
          "Found gross pay only. Uncheck or edit the amount to your take-home (net) before saving.",
      };
    }

    if (unique.length === 0) {
      return {
        rows: [],
        error:
          "No clear income lines found. Try a clearer screenshot, or enter it manually.",
      };
    }

    return {
      rows: unique,
      ocrHint: hasNet
        ? "Net / take-home lines are checked; gross is left unchecked."
        : undefined,
    };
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
