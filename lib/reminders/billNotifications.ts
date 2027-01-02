/**
 * Browser / installed-PWA bill reminders using the Notification API.
 * Works on phone and computer when permission is granted.
 * Best results when AskBen is added to the home screen.
 *
 * Important limits:
 * - Pop-ups fire when the app is open (or brought to the foreground).
 * - iPhone: must open from the Home Screen icon (not Safari tab), iOS 16.4+.
 * - True background push would need a server + Web Push subscription.
 */

import { playFanfare } from "@/lib/sounds";

const PREF_KEY = "askben_bill_reminders";
const LAST_RUN_KEY = "askben_bill_reminders_last";
const SHOWN_KEY = "askben_bill_reminders_shown";

export type ReminderItem = {
  id: string;
  name: string;
  amount?: number | string | null;
  due_date?: string | null;
  due_day?: number | string | null;
  kind?: string | null;
};

export function areBillRemindersEnabled(): boolean {
  if (typeof window === "undefined") return false;
  const v = localStorage.getItem(PREF_KEY);
  return v === "1";
}

export function setBillRemindersEnabled(on: boolean) {
  if (typeof window === "undefined") return;
  localStorage.setItem(PREF_KEY, on ? "1" : "0");
  if (on) {
    try {
      localStorage.removeItem(LAST_RUN_KEY);
    } catch {
      /* ignore */
    }
  }
}

export function notificationPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<
  NotificationPermission | "unsupported"
> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  if (Notification.permission === "granted") return "granted";
  if (Notification.permission === "denied") return "denied";
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

function resolveDueDate(item: ReminderItem): string | null {
  const day = Number(item.due_day);
  const stored = item.due_date ? String(item.due_date).slice(0, 10) : null;

  const today = new Date();
  const startToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  // If stored due_date is still today or in the future, use it
  if (stored) {
    const storedDate = new Date(`${stored}T00:00:00`);
    if (!Number.isNaN(storedDate.getTime()) && storedDate >= startToday) {
      return stored;
    }
  }

  // Roll forward from due_day (or from a stale due_date's day-of-month)
  const rollDay =
    day >= 1 && day <= 31
      ? day
      : stored
        ? new Date(`${stored}T00:00:00`).getDate()
        : 0;

  if (!rollDay || rollDay < 1 || rollDay > 31) return stored;

  const y = today.getFullYear();
  const m = today.getMonth();
  const thisLast = new Date(y, m + 1, 0).getDate();
  let due = new Date(y, m, Math.min(rollDay, thisLast));
  if (due < startToday) {
    const nextLast = new Date(y, m + 2, 0).getDate();
    due = new Date(y, m + 1, Math.min(rollDay, nextLast));
  }
  const mm = String(due.getMonth() + 1).padStart(2, "0");
  const dd = String(due.getDate()).padStart(2, "0");
  return `${due.getFullYear()}-${mm}-${dd}`;
}

function daysUntilISO(iso: string): number | null {
  const target = new Date(`${iso}T00:00:00`);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (Number.isNaN(target.getTime())) return null;
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

function moneyLabel(amount?: number | string | null): string {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return "";
  return ` · $${n.toFixed(2)}`;
}

function duePhrase(days: number): string {
  if (days < 0)
    return `overdue by ${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"}`;
  if (days === 0) return "due today";
  if (days === 1) return "due tomorrow";
  return `due in ${days} days`;
}

function alreadyShownToday(id: string, days: number): boolean {
  try {
    const raw = localStorage.getItem(SHOWN_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    const today = new Date().toISOString().slice(0, 10);
    return map[`${id}:${days}`] === today;
  } catch {
    return false;
  }
}

function markShown(id: string, days: number) {
  try {
    const raw = localStorage.getItem(SHOWN_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    const today = new Date().toISOString().slice(0, 10);
    map[`${id}:${days}`] = today;
    const keys = Object.keys(map);
    if (keys.length > 40) {
      keys.slice(0, keys.length - 40).forEach((k) => delete map[k]);
    }
    localStorage.setItem(SHOWN_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

function showOne(title: string, body: string, tag: string) {
  try {
    const n = new Notification(title, {
      body,
      tag,
      icon: "/ben-head.png",
      badge: "/ben-head.png",
      requireInteraction: false,
    });
    n.onclick = () => {
      window.focus();
      window.location.href = "/bills";
      n.close();
    };
  } catch {
    /* ignore */
  }
}

/** Immediate test pop-up (ignores due dates / throttle). */
export function sendTestBillNotification(): boolean {
  if (notificationPermission() !== "granted") return false;
  showOne(
    "AskBen: test reminder",
    "Pop-ups are working. You'll get these when a bill or debt is due within 3 days (while the app is open).",
    `askben-test-${Date.now()}`
  );
  try {
    playFanfare();
  } catch {
    /* ignore */
  }
  return true;
}

/**
 * Scan bills/debts and fire OS notifications for items due within `daysAhead`
 * (and overdue). At most one notification per item per day.
 * Plays a short fanfare when at least one reminder is shown (app in foreground).
 */
export async function checkAndNotifyDueItems(
  bills: ReminderItem[],
  debts: ReminderItem[],
  daysAhead = 3,
  opts?: { force?: boolean }
): Promise<number> {
  if (!areBillRemindersEnabled()) return 0;
  if (notificationPermission() !== "granted") return 0;

  if (!opts?.force) {
    try {
      const last = Number(localStorage.getItem(LAST_RUN_KEY) || 0);
      if (Date.now() - last < 5 * 60 * 1000) return 0;
      localStorage.setItem(LAST_RUN_KEY, String(Date.now()));
    } catch {
      /* continue */
    }
  } else {
    try {
      localStorage.setItem(LAST_RUN_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
  }

  let sent = 0;
  const items: Array<ReminderItem & { label: string }> = [
    ...bills.map((b) => ({ ...b, label: "Bill" })),
    ...debts.map((d) => ({ ...d, label: "Debt" })),
  ];

  for (const item of items) {
    const due = resolveDueDate(item);
    if (!due) continue;
    const days = daysUntilISO(due);
    if (days === null) continue;
    if (days > daysAhead) continue;
    if (!opts?.force && alreadyShownToday(item.id, days)) continue;

    const title =
      days < 0
        ? `AskBen: ${item.label} overdue`
        : days === 0
          ? `AskBen: ${item.label} due today`
          : `AskBen: ${item.label} coming up`;

    const body = `${item.name}${moneyLabel(item.amount)} — ${duePhrase(days)}`;
    showOne(title, body, `askben-${item.id}-${days}`);
    markShown(item.id, days);
    sent += 1;
  }

  if (sent > 0) {
    try {
      playFanfare();
    } catch {
      /* ignore audio failures */
    }
  }

  return sent;
}
