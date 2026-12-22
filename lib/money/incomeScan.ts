import { clampMoney } from "@/lib/money/math";
import { todayLocalISO } from "@/lib/money/dates";
import { ocrImageFile, parseTransactionsScreenshot } from "@/lib/money/receiptOcr";

export type ScanIncomeRow = {
  source_name: string;
  amount: number;
  date_iso: string;
  selected: boolean;
  /** Hours worked for this paycheck, when known (ADP Statements). */
  hours?: number | null;
};

const MONTH: Record<string, string> = {
  jan: "01",
  january: "01",
  feb: "02",
  february: "02",
  mar: "03",
  march: "03",
  apr: "04",
  april: "04",
  may: "05",
  jun: "06",
  june: "06",
  jul: "07",
  july: "07",
  aug: "08",
  august: "08",
  sep: "09",
  sept: "09",
  september: "09",
  oct: "10",
  october: "10",
  nov: "11",
  november: "11",
  dec: "12",
  december: "12",
};

/** Dollar amounts only — requires $ or a value that looks like pay (usually >= 100). */
function moneyOnLine(line: string): number[] {
  const out: number[] = [];
  // Prefer explicit $
  const withDollar = /\$\s*(\d{1,3}(?:,\d{3})*|\d+)\.(\d{2})/g;
  let m: RegExpExecArray | null;
  while ((m = withDollar.exec(line)) !== null) {
    const n = Number(`${m[1].replace(/,/g, "")}.${m[2]}`);
    if (Number.isFinite(n) && n > 0) out.push(n);
  }
  if (out.length > 0) return out;

  // Fallback: large amounts without $ (still not hour-sized)
  const bare = /(?<!\d)(\d{1,3}(?:,\d{3})+|\d{3,})\.(\d{2})(?!\d)/g;
  while ((m = bare.exec(line)) !== null) {
    const n = Number(`${m[1].replace(/,/g, "")}.${m[2]}`);
    // Skip hour-like values (under $80 without a $ sign)
    if (Number.isFinite(n) && n >= 80) out.push(n);
  }
  return out;
}

/** Hours: number without $, typically 1–80 with optional decimals (e.g. 39.17). */
function hoursOnLine(line: string): number | null {
  if (/\$/.test(line)) return null;
  if (/gross|take\s*home|net\s*pay|pay/i.test(line) && !/hours?/i.test(line))
    return null;

  const m = line.match(/(?<!\d)(\d{1,2})\.(\d{1,2})(?!\d)/);
  if (!m) {
    const whole = line.match(/(?<!\d)([1-9]\d?)(?!\d)/);
    if (whole) {
      const h = Number(whole[1]);
      if (h >= 1 && h <= 80) return h;
    }
    return null;
  }
  const h = Number(`${m[1]}.${m[2]}`);
  if (h >= 1 && h <= 80) return h;
  return null;
}

function parseDateLine(line: string): string | null {
  const m = line.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2}),?\s+(20\d{2})\b/i
  );
  if (!m) return null;
  const month = MONTH[m[1].toLowerCase()];
  if (!month) return null;
  const day = String(Number(m[2])).padStart(2, "0");
  return `${m[3]}-${month}-${day}`;
}

function looksLikeAdpStatementsList(text: string): boolean {
  const t = text.toLowerCase();
  const hasStatements =
    t.includes("statements") ||
    t.includes("activity") ||
    (t.includes("gross") && t.includes("take home")) ||
    (t.includes("gross") && t.includes("take-home"));
  const dateCount = (
    text.match(
      /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+20\d{2}\b/gi
    ) || []
  ).length;
  return hasStatements && dateCount >= 2;
}

/**
 * ADP "Statements & Activity" list:
 *   Dec 24, 2026
 *   Gross / Take Home / Hours
 *   $1,116.35  $838.35  39.17
 * Returns one row per paycheck using Take Home only.
 */
function parseAdpStatementsList(
  text: string,
  fallbackDate: string
): ScanIncomeRow[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  type Period = {
    date_iso: string;
    moneys: number[];
    hours: number | null;
  };

  const periods: Period[] = [];
  let current: Period | null = null;

  function startPeriod(date_iso: string) {
    current = { date_iso, moneys: [], hours: null };
    periods.push(current);
  }

  for (const line of lines) {
    const dateIso = parseDateLine(line);
    if (dateIso) {
      startPeriod(dateIso);
      // Same line might also carry numbers (rare)
    }

    if (!current) {
      // Numbers before first date — ignore for multi-list
      continue;
    }

    // Skip pure header lines
    if (/^gross\b/i.test(line) && !/\d/.test(line)) continue;
    if (/^take\s*home\b/i.test(line) && !/\d/.test(line)) continue;
    if (/^hours?\b/i.test(line) && !/\d/.test(line)) continue;

    for (const n of moneyOnLine(line)) {
      if (!current.moneys.includes(n)) current.moneys.push(n);
    }

    // Hours: only from lines that look like hours, never from $ amounts
    if (/hours?/i.test(line) || !/\$/.test(line)) {
      const h = hoursOnLine(line);
      // Don't treat a money value as hours
      if (h != null && !current.moneys.some((x) => Math.abs(x - h) < 0.001)) {
        // Prefer hour values in the typical range when multiple candidates
        if (current.hours == null || (h >= 5 && h <= 60)) {
          current.hours = h;
        }
      }
    }
  }

  const rows: ScanIncomeRow[] = [];

  for (const p of periods) {
    if (p.moneys.length === 0) continue;

    // Two money values: larger = gross, smaller = take-home
    let takeHome: number;
    let gross: number | null = null;
    if (p.moneys.length >= 2) {
      const sorted = [...p.moneys].sort((a, b) => b - a);
      gross = sorted[0];
      takeHome = sorted[1];
      // If more than 2, pick the second-largest under gross as take-home
      for (const n of sorted) {
        if (n < gross) {
          takeHome = n;
          break;
        }
      }
    } else {
      takeHome = p.moneys[0];
    }

    // Reject hour-sized "pay" when we only found one small number without $
    if (takeHome < 80 && p.moneys.length === 1 && p.hours != null) {
      continue;
    }

    rows.push({
      source_name: "Take-home pay (net)",
      amount: clampMoney(takeHome),
      date_iso: p.date_iso || fallbackDate || todayLocalISO(),
      selected: true,
      hours:
        p.hours != null && p.hours >= 1 && p.hours <= 80
          ? Math.round(p.hours * 100) / 100
          : null,
    });
  }

  return rows;
}

function amountsOnLine(line: string): number[] {
  return moneyOnLine(line);
}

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

    const same = amountsOnLine(line);
    if (same.length > 0) return pickCurrentAmount(same);

    for (let j = i + 1; j <= Math.min(i + 3, lines.length - 1); j++) {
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
  if (/ytd\s*net/.test(l)) return false;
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

  if (net != null && gross != null && net >= gross) {
    net = null;
    for (let i = 0; i < lines.length; i++) {
      if (!isNetLabel(lines[i])) continue;
      const all = [
        ...amountsOnLine(lines[i]),
        ...(i + 1 < lines.length ? amountsOnLine(lines[i + 1]) : []),
      ];
      const underGross = all.filter((a) => a > 0 && a < gross!);
      if (underGross.length > 0) {
        net = Math.min(...underGross);
        break;
      }
    }
  }

  if (net == null) {
    const m = text.match(
      /(?:net\s*pay|take\s*home)[^\d$]{0,40}\$\s*(\d{1,3}(?:,\d{3})*|\d+)\.(\d{2})/i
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

    // 1) ADP Statements & Activity multi-paycheck list
    if (looksLikeAdpStatementsList(text)) {
      const listRows = parseAdpStatementsList(text, date);
      if (listRows.length > 0) {
        return {
          rows: listRows,
          ocrHint: `Found ${listRows.length} paycheck${listRows.length === 1 ? "" : "s"} (take-home). Hours are saved in the note when detected. Uncheck any you do not want.`,
        };
      }
    }

    // 2) Single paystub detail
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

    // 3) Generic deposits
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
        // Skip tiny amounts that are almost certainly hours misread as pay
        const amt = Math.abs(clampMoney(row.amount));
        return {
          source_name: isNet
            ? "Take-home pay (net)"
            : isGross
              ? "Gross pay (not take-home)"
              : name,
          amount: amt,
          date_iso:
            row.dateText && /^\d{4}-\d{2}-\d{2}$/.test(row.dateText)
              ? row.dateText
              : date,
          selected: isGross ? false : true,
        };
      })
      .filter((row) => row.amount > 0 && Number.isFinite(row.amount))
      // Drop hour-like noise from generic path when many larger pays exist
      .filter((row) => row.amount >= 50 || pool.length <= 2);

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
    .map((row) => {
      const amount = Math.abs(clampMoney(row.amount));
      const date_iso =
        row.date_iso &&
        /^\d{4}-\d{2}-\d{2}$/.test(String(row.date_iso).slice(0, 10))
          ? String(row.date_iso).slice(0, 10)
          : todayLocalISO();

      const noteParts = ["Imported from scanner"];
      if (row.hours != null && row.hours > 0) {
        noteParts.push(`Hours: ${row.hours}`);
      }

      return {
        user_id: userId,
        source_name: (row.source_name || "Income").trim() || "Income",
        amount,
        date_iso,
        note: noteParts.join(" • "),
      };
    })
    .filter((row) => row.amount > 0);
}
