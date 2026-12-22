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
 */
export default function BillReminderWatcher() {
  useEffect(() => {
    let cancelled = false;

    async function run() {
      if (!areBillRemindersEnabled()) return;
      if (notificationPermission() !== "granted") return;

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

      await checkAndNotifyDueItems(bills, debts, 3);
    }

    const t = window.setTimeout(() => {
      void run();
    }, 2500);

    const onVis = () => {
      if (document.visibilityState === "visible") void run();
    };
    document.addEventListener("visibilitychange", onVis);

    return () => {
      cancelled = true;
      window.clearTimeout(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return null;
}
