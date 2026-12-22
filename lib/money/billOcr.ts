import { ocrImageFile } from "@/lib/money/receiptOcr";

export type ParsedBill = {
  name?: string;
  amount?: number;
  dueDate?: string;
  category?: string;
  frequency?: "monthly" | "biweekly" | "once";
};

export type ParsedDebt = {
  name?: string;
  balance?: number;
  minPayment?: number;
  dueDate?: string;
  apr?: number;
};

const MONTHS: Record<string, string> = {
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

function moneyFrom(line: string): number | undefined {
  const match = line.match(
    /\$?\s*(\d{1,4}(?:[,\s]\d{3})*(?:\.\d{2})?)\b/
  );
  if (!match) return undefined;
  const n = Number(match[1].replace(/[,\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function dateFrom(line: string): string | undefined {
  const iso = line.match(/\b(20\d{2})[-\/](\d{1,2})[-\/](\d{1,2})\b/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  }

  const us = line.match(/\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})\b/);
  if (us) {
    const year = us[3].length === 2 ? `20${us[3]}` : us[3];
    return `${year}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
  }

  const named = line.match(
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:,?\s*(20\d{2}))?\b/i
  );
  if (named) {
    const month = MONTHS[named[1].toLowerCase()];
    const day = named[2].padStart(2, "0");
    const year = named[3] || String(new Date().getFullYear());
    return `${year}-${month}-${day}`;
  }

  return undefined;
}

function guessCategory(name: string): string {
  const m = name.toLowerCase();
  if (/rent|mortgage|lease|hoa|apartment/.test(m)) return "household";
  if (/electric|water|gas|utility|internet|phone|cable|wifi/.test(m))
    return "utilities";
  if (/car|auto|insurance|geico|progressive|state farm/.test(m))
    return /insurance/.test(m) ? "insurance" : "transportation";
  if (/insurance|health|dental|vision|premium/.test(m)) return "insurance";
  if (/netflix|spotify|hulu|subscription|prime|disney/.test(m))
    return "subscriptions";
  if (/medical|doctor|hospital|pharmacy|clinic/.test(m)) return "medical";
  return "other";
}

function guessFrequency(text: string): "monthly" | "biweekly" | "once" {
  const t = text.toLowerCase();
  if (/bi[\s-]?weekly|every\s*2\s*weeks|every\s*two\s*weeks/.test(t))
    return "biweekly";
  if (/monthly|each month|every month|per month/.test(t)) return "monthly";
  return "monthly";
}

/** Parse one bill-statement screenshot into fillable fields. */
export function parseBillScreenshot(text: string): ParsedBill {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let amount: number | undefined;
  let dueDate: string | undefined;
  let name: string | undefined;

  for (const line of lines) {
    const lower = line.toLowerCase();
    if (!amount && /amount|due|payment|total|balance/.test(lower)) {
      amount = moneyFrom(line);
    }
    if (!dueDate && /due|date|pay by|payment date/.test(lower)) {
      dueDate = dateFrom(line);
    }
  }

  if (!amount) {
    for (const line of lines) {
      const n = moneyFrom(line);
      if (n) {
        amount = n;
        break;
      }
    }
  }

  if (!dueDate) {
    for (const line of lines) {
      const d = dateFrom(line);
      if (d) {
        dueDate = d;
        break;
      }
    }
  }

  name =
    lines.find(
      (line) =>
        /[A-Za-z]/.test(line) &&
        line.length >= 3 &&
        line.length <= 48 &&
        !/\d{1,4}(?:[,\s]\d{3})*\.\d{2}/.test(line) &&
        !/due|date|amount|total|balance|account|statement/i.test(line)
    ) || undefined;

  return {
    name,
    amount,
    dueDate,
    category: name ? guessCategory(name) : undefined,
    frequency: guessFrequency(text),
  };
}

/** Parse multiple candidate bills from multi-line OCR text. */
export function parseBillScreenshotMulti(text: string): ParsedBill[] {
  const primary = parseBillScreenshot(text);
  const results: ParsedBill[] = [];
  if (primary.name || primary.amount) results.push(primary);

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    const amount = moneyFrom(line);
    if (!amount) continue;
    const name = line
      .replace(/\$?\s*\d{1,4}(?:[,\s]\d{3})*(?:\.\d{2})?/g, "")
      .replace(/\b(due|monthly|biweekly)\b/gi, "")
      .trim();
    if (!name || name.length < 3) continue;
    if (results.some((r) => r.name === name && r.amount === amount)) continue;
    results.push({
      name,
      amount,
      dueDate: dateFrom(line) || primary.dueDate,
      category: guessCategory(name),
      frequency: guessFrequency(line + " " + text),
    });
  }

  return results.slice(0, 8);
}

export function parseDebtScreenshotLocal(text: string): ParsedDebt {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  function moneyAfter(keys: string[]) {
    for (const line of lines) {
      const lower = line.toLowerCase();
      if (!keys.some((k) => lower.includes(k))) continue;
      const n = moneyFrom(line);
      if (n) return n;
    }
    return undefined;
  }

  let apr: number | undefined;
  for (const line of lines) {
    const m = line.match(/(\d{1,2}(?:\.\d{1,2})?)\s*%/);
    if (m) {
      apr = Number(m[1]);
      break;
    }
  }

  const name = lines.find(
    (line) =>
      /[A-Za-z]/.test(line) &&
      line.length >= 3 &&
      line.length <= 40 &&
      !/balance|payment|due|apr|limit|account/i.test(line)
  );

  return {
    name,
    balance: moneyAfter(["balance", "current balance", "statement balance"]),
    minPayment: moneyAfter([
      "minimum payment",
      "min payment",
      "payment due",
      "minimum due",
    ]),
    dueDate: lines.map(dateFrom).find(Boolean),
    apr,
  };
}

export async function scanBillImage(file: File) {
  const { text, confidence } = await ocrImageFile(file);
  return {
    text,
    confidence,
    bills: parseBillScreenshotMulti(text),
    debt: parseDebtScreenshotLocal(text),
  };
}
