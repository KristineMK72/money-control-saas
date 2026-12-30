"use client";

import { useEffect, useState } from "react";
import {
  areBillRemindersEnabled,
  notificationPermission,
  requestNotificationPermission,
  sendTestBillNotification,
  setBillRemindersEnabled,
} from "@/lib/reminders/billNotifications";
import { initAudio, playFanfare } from "@/lib/sounds";

function isIOSDevice() {
  if (typeof navigator === "undefined") return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

function isStandalonePWA() {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    window.matchMedia("(display-mode: standalone)").matches
  );
}

export default function BillReminderSettings() {
  const [enabled, setEnabled] = useState(false);
  const [perm, setPerm] = useState<
    NotificationPermission | "unsupported" | "unknown"
  >("unknown");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [ios, setIos] = useState(false);
  const [standalone, setStandalone] = useState(false);

  useEffect(() => {
    setEnabled(areBillRemindersEnabled());
    setPerm(notificationPermission());
    setIos(isIOSDevice());
    setStandalone(isStandalonePWA());
  }, []);

  async function enableReminders() {
    setBusy(true);
    setNote("");
    await initAudio();
    const result = await requestNotificationPermission();
    setPerm(result);

    if (result === "unsupported") {
      if (ios && !standalone) {
        setNote(
          "On iPhone, open Share → Add to Home Screen, then open AskBen from that icon and try again."
        );
      } else if (ios) {
        setNote(
          "Still blocked. Needs iOS 16.4+, and Notifications must be allowed for AskBen in Settings → Notifications."
        );
      } else {
        setNote("This browser does not support notification pop-ups.");
      }
      setBusy(false);
      return;
    }
    if (result === "denied") {
      setNote(
        ios
          ? "Blocked by iPhone. Settings → Notifications → AskBen → Allow Notifications, then open the home-screen app and try again."
          : "Notifications are blocked. Enable them for askben.buzz in browser settings, then try again."
      );
      setBusy(false);
      return;
    }

    setBillRemindersEnabled(true);
    setEnabled(true);
    // Prove pop-ups work right away
    sendTestBillNotification();
    setNote(
      "Reminders on — test pop-up sent. Real bill alerts fire when you open AskBen and something is due within 3 days."
    );
    setBusy(false);
  }

  function disableReminders() {
    setBillRemindersEnabled(false);
    setEnabled(false);
    setNote("Bill reminders turned off.");
  }

  function testPopup() {
    void initAudio().then(() => {
      const ok = sendTestBillNotification();
      if (!ok) {
        setPerm(notificationPermission());
        setNote(
          "Could not show a pop-up. Permission must be “granted” and (on iPhone) you must open AskBen from the Home Screen icon."
        );
      } else {
        setNote("Test pop-up sent. If you didn’t see it, check Focus mode and notification settings for AskBen.");
      }
    });
  }

  const showIOSHelp = ios && (perm === "unsupported" || !standalone || perm === "denied");

  return (
    <div
      className="rounded-2xl p-4"
      style={{
        border: "1px solid rgba(201,168,76,.28)",
        background: "rgba(0,0,0,.45)",
      }}
    >
      <h2 className="mb-2 font-cinzel text-lg font-bold text-[#c9a84c]">
        Bill & debt reminders
      </h2>
      <p className="mb-3 text-sm text-[#d6c09a]">
        Pop-ups (with fanfare) when something is due in the next 3 days or
        overdue. They fire when you open AskBen — not while the phone is fully
        asleep with the app closed.
      </p>

      {showIOSHelp && (
        <div
          className="mb-3 rounded-xl px-3 py-3 text-sm text-[#f5e6c8]"
          style={{
            background: "rgba(201,168,76,.1)",
            border: "1px solid rgba(201,168,76,.28)",
          }}
        >
          <p className="font-cinzel text-xs font-bold uppercase tracking-widest text-[#c9a84c]">
            iPhone — if pop-ups stopped
          </p>
          <ol className="mt-2 list-decimal space-y-1 pl-4 text-[#d6c09a]">
            <li>Open AskBen from the <b>Home Screen</b> icon (not the Safari tab)</li>
            <li>
              Phone Settings → Notifications → AskBen → turn <b>Allow
              Notifications</b> on
            </li>
            <li>Turn off Focus / Do Not Disturb if it is silencing banners</li>
            <li>Come here and tap Enable, then Send test pop-up</li>
          </ol>
          <p className="mt-2 text-xs text-[#9a7d5a]">
            Safari in the browser bar cannot show these. The home-screen app can
            (iOS 16.4+).
          </p>
        </div>
      )}

      <div className="space-y-3">
        <div
          className="flex items-center justify-between rounded-xl px-4 py-3"
          style={{
            background: "rgba(107,68,35,.14)",
            border: "1px solid rgba(201,168,76,.22)",
          }}
        >
          <span className="font-cinzel text-sm font-bold text-[#f5e6c8]">
            Status
          </span>
          <span
            className="rounded-full px-4 py-1 text-xs font-bold"
            style={{
              background: enabled ? "#c9a84c" : "rgba(0,0,0,.35)",
              color: enabled ? "#1a0f0a" : "#9a7d5a",
            }}
          >
            {enabled ? "On" : "Off"}
          </span>
        </div>

        <p className="text-xs text-[#9a7d5a]">
          Browser permission:{" "}
          {perm === "unknown"
            ? "…"
            : perm === "unsupported"
              ? ios
                ? "needs home screen app"
                : "not supported"
              : perm}
          {ios && !standalone ? " · opened in Safari" : ""}
          {ios && standalone ? " · home screen app" : ""}
        </p>

        {enabled ? (
          <>
            <button
              type="button"
              onClick={testPopup}
              className="w-full rounded-xl px-5 py-3 font-cinzel font-bold"
              style={{ background: "#c9a84c", color: "#1a0f0a" }}
            >
              Send test pop-up
            </button>
            <button
              type="button"
              onClick={() => {
                void initAudio().then(() => playFanfare());
              }}
              className="w-full rounded-xl px-5 py-2 font-cinzel text-sm font-bold text-[#c9a84c]"
              style={{
                background: "rgba(107,68,35,.12)",
                border: "1px solid rgba(201,168,76,.25)",
              }}
            >
              Preview fanfare only
            </button>
            <button
              type="button"
              onClick={disableReminders}
              className="w-full rounded-xl px-5 py-3 font-cinzel font-bold text-[#c9a84c]"
              style={{
                background: "rgba(107,68,35,.18)",
                border: "1px solid rgba(201,168,76,.35)",
              }}
            >
              Turn reminders off
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void enableReminders()}
            className="w-full rounded-xl px-5 py-3 font-cinzel font-bold disabled:opacity-50"
            style={{ background: "#c9a84c", color: "#1a0f0a" }}
          >
            {busy ? "Requesting permission…" : "Enable bill reminders"}
          </button>
        )}

        {note && (
          <p className="text-center text-xs font-cinzel text-[#c9a84c]">{note}</p>
        )}
      </div>
    </div>
  );
}
