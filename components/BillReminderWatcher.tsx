"use client";

import { useEffect } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  areBillRemindersEnabled,
  checkAndNotifyDueItems,
  notificationPermission,
  type ReminderItem,
} from "@/lib/reminders/billNotifications";

/**
 * When the user is signed in and has bill reminders enabled + notification
 * permission, scan bills/debts and show OS pop-ups for items due soon.
 * Runs on open and whenever the app returns to the foreground.
 */
export default function BillReminderWatcher() {
  useEffect(() => {
    let cancelled = false;

    async function run(force = false) {
      if (!areBillRemindersEnabled()) return;
      if (notificationPermission() !== "granted") return;

      try {
        const supabase = createSupabaseBrowserClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user || cancelled) return;

        const [billsRes, debtsRes] = await Promise.all([
          supabase
            .from("bills")
            .select("id, name, target, monthly_target, due_date, due_day")
            .eq("user_id", user.id),
          supabase
            .from("debts")
            .select(
              "id, name, min_payment, monthly_min_payment, due_date, due_day, balance"
            )
            .eq("user_id", user.id),
        ]);

        if (cancelled) return;

        const bills: ReminderItem[] = (billsRes.data || []).map((b) => ({
          id: b.id,
          name: b.name,
          amount: b.monthly_target ?? b.target,
          due_date: b.due_date,
          due_day: b.due_day,
          kind: "bill",
        }));

        const debts: ReminderItem[] = (debtsRes.data || []).map((d) => ({
          id: d.id,
          name: d.name,
          amount: d.monthly_min_payment ?? d.min_payment ?? d.balance,
          due_date: d.due_date,
          due_day: d.due_day,
          kind: "debt",
        }));

        await checkAndNotifyDueItems(bills, debts, 3, { force });
      } catch (err) {
        console.error("BillReminderWatcher", err);
      }
    }

    // First check shortly after load
    const t = window.setTimeout(() => {
      void run(false);
    }, 2000);

    const onVis = () => {
      if (document.visibilityState === "visible") void run(false);
    };
    document.addEventListener("visibilitychange", onVis);

    // Also check when the tab/window gains focus (common on phone resume)
    const onFocus = () => {
      void run(false);
    };
    window.addEventListener("focus", onFocus);

    return () => {
      cancelled = true;
      window.clearTimeout(t);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  return null;
}
