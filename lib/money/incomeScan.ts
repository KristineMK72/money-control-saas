import { clampMoney } from "@/lib/money/math";
import { todayLocalISO } from "@/lib/money/dates";
import { ocrImageFile, parseTransactionsScreenshot } from "@/lib/money/receiptOcr";

export type ScanIncomeRow = {
  source_name: string;
  amount: number;
  date_iso: string;
  selected: boolean;
};

/** Extract all $ amounts from a line (handles Current | YTD columns). */
function amountsOnLine(line: string): number[] {
  const out: number[] = [];
  const re = /\$?\s*(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    const n = Number(`${m[1].replace(/,/g, "")}.${m[2]}`);
    if (Number.isFinite(n) && n > 0) out.push(n);
  }
  return out;
}

/**
 * ADP often prints:  Label .... Current .... YTD
 * Prefer the first (Current) amount when two are present.
 */
function pickCurrentAmount(amounts: number[]): number | null {
  if (amounts.length === 0) return null;
  return amounts[0];
}

function findLabeledAmount(
  lines: string[],
  labelTest: (line: string) => boolean
): number | null {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!labelTest(line)) continue;

    // Prefer amount(s) on the same line (rightmost group is often YTD — take first/Current)
    const same = amountsOnLine(line);
    if (same.length > 0) return pickCurrentAmount(same);

    // Amount on following lines (label alone, then numbers)
    for (let j = i + 1; j <= Math.min(i + 3, lines.length - 1); j++) {
      // Stop if we hit another major label
      if (
        /gross\s*pay|net\s*pay|take[\s-]*home|federal|fica|medicare|deduction/i.test(
          lines[j]
        ) &&
        !labelTest(lines[j])
      ) {
        break;
      }
      const next = amountsOnLine(lines[j]);
      if (next.length > 0) return pickCurrentAmount(next);
    }
  }
  return null;
}

function isNetLabel(line: string): boolean {
  const l = line.toLowerCase();
  // Avoid matching "net" inside unrelated words; require pay-context
  if (/ytd\s*net/.test(l)) return false; // YTD net can still be OK but prefer current
  return (
    /net\s*pay/.test(l) ||
    /take[\s-]*home/.test(l) ||
    /net\s*earnings/.test(l) ||
    /net\s*check/.test(l) ||
    /amount\s*deposited/.test(l) ||
    /direct\s*deposit/.test(l) ||
    /paid\s*to\s*you/.test(l) ||
    /^net\b/.test(l.trim()) ||
    /\bnet\s*pay\b/.test(l)
  );
}

function isGrossLabel(line: string): boolean {
  const l = line.toLowerCase();
  return (
    /gross\s*pay/.test(l) ||
    /gross\s*earnings/.test(l) ||
    /gross\s*wages/.test(l) ||
    /current\s*gross/.test(l) ||
    (/total\s*earnings/.test(l) && !/net/.test(l)) ||
    (/^gross\b/.test(l.trim()) && !/net/.test(l))
  );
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

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let net = findLabeledAmount(lines, isNetLabel);
  let gross = findLabeledAmount(lines, isGrossLabel);

  // Sanity: take-home must be less than gross when both exist
  if (net != null && gross != null && net >= gross) {
    // Likely grabbed gross or YTD by mistake — try alternate amounts on net lines
    net = null;
    for (let i = 0; i < lines.length; i++) {
      if (!isNetLabel(lines[i])) continue;
      const all = [
        ...amountsOnLine(lines[i]),
        ...(i + 1 < lines.length ? amountsOnLine(lines[i + 1]) : []),
      ];
      // Prefer the smallest positive amount under gross (current net, not YTD)
      const underGross = all.filter((a) => a > 0 && a < gross!);
      if (underGross.length > 0) {
        net = Math.min(...underGross);
        break;
      }
    }
  }

  // If still no net, search whole text for "Net Pay" patterns with amount after
  if (net == null) {
    const m = text.match(
      /net\s*pay[^\d$]{0,40}\$?\s*(\d{1,3}(?:,\d{3})+|\d+)\.(\d{2})/i
    );
    if (m) {
      const n = Number(`${m[1].replace(/,/g, "")}.${m[2]}`);
      if (Number.isFinite(n) && n > 0 && (gross == null || n < gross)) net = n;
    }
  }

  const date = fallbackDate || todayLocalISO();
  const rows: ScanIncomeRow[] = [];

  if (net != null && net > 0) {
    rows.push({
      source_name: "Take-home pay (net)",
      amount: clampMoney(net),
      date_iso: date,
      selected: true,
    });
  }

  if (gross != null && gross > 0) {
    // Always show gross unchecked so user can compare
    const already =
      net != null && Math.abs(clampMoney(gross) - clampMoney(net)) < 0.01;
    if (!already) {
      rows.push({
        source_name: "Gross pay (not take-home)",
        amount: clampMoney(gross),
        date_iso: date,
        selected: false,
      });
    }
  }

  return rows.length > 0 ? rows : null;
}

export async function scanIncomeFromFile(
  imageFile: File,
  fallbackDate: string
): Promise<{ rows: ScanIncomeRow[]; error?: string; ocrHint?: string }> {
  try {
    const { text } = await ocrImageFile(imageFile);
    const date = fallbackDate || todayLocalISO();

    // Paystub / ADP: resolve net vs gross carefully
    const paystubRows = pickPaystubRows(text, date);
    if (paystubRows && paystubRows.some((r) => r.amount > 0)) {
      const netRow = paystubRows.find((r) => r.selected);
      const grossRow = paystubRows.find((r) => /gross/i.test(r.source_name));
      let hint =
        "Paystub detected. Net / take-home is checked; gross is left unchecked.";
      if (netRow && grossRow && netRow.amount >= grossRow.amount) {
        hint =
          "Could not confirm net < gross — please edit the take-home amount before saving.";
      } else if (!netRow && grossRow) {
        hint =
          "Only gross was found. Edit that amount to your take-home (net) pay, then check the box and save.";
        grossRow.selected = false;
        grossRow.source_name = "Gross pay — change to net before saving";
      }
      return { rows: paystubRows, ocrHint: hint };
    }

    // Generic multi-line deposits / earnings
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

    const incomeRows: ScanIncomeRow[] = pool
      .map((row) => {
        const name = (row.merchant || "Income").slice(0, 120);
        const isGross = /gross/i.test(name);
        const isNet = /net\s*pay|take[\s-]*home|direct\s*deposit/i.test(name);
        return {
          source_name: isNet
            ? "Take-home pay (net)"
            : isGross
              ? "Gross pay (not take-home)"
              : name,
          amount: Math.abs(clampMoney(row.amount)),
          date_iso:
            row.dateText && /^\d{4}-\d{2}-\d{2}$/.test(row.dateText)
              ? row.dateText
              : date,
          selected: isGross ? false : true,
        };
      })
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

    return {
      rows: unique,
      ocrHint:
        unique.length > 1
          ? `Found ${unique.length} lines. Uncheck any you do not want, edit amounts, then Save.`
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
