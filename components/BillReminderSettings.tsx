"use client";

import { useEffect, useState } from "react";
import {
  areBillRemindersEnabled,
  notificationPermission,
  requestNotificationPermission,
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
    // Unlock audio so fanfare can play later (and for this success cue)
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
        "Notifications are blocked. Enable them in your browser or phone settings for askben.buzz, then try again."
      );
      setBusy(false);
      return;
    }

    setBillRemindersEnabled(true);
    setEnabled(true);
    playFanfare();
    setNote(
      "Reminders on — you’ll hear a short fanfare with the pop-up when a bill or debt is due within 3 days (or overdue)."
    );
    setBusy(false);
  }

  function disableReminders() {
    setBillRemindersEnabled(false);
    setEnabled(false);
    setNote("Bill reminders turned off.");
  }

  const showIOSHelp = ios && (perm === "unsupported" || !standalone);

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
        Get a phone or computer pop-up (with a short fanfare) when something is
        due in the next 3 days or overdue.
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
            iPhone setup
          </p>
          <ol className="mt-2 list-decimal space-y-1 pl-4 text-[#d6c09a]">
            <li>Tap the Share button in Safari</li>
            <li>Choose Add to Home Screen</li>
            <li>Open AskBen from the new home screen icon</li>
            <li>Come back here and tap Enable</li>
          </ol>
          <p className="mt-2 text-xs text-[#9a7d5a]">
            Safari in the browser bar cannot show these pop-ups. The home-screen
            app can (iOS 16.4+).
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

        {enabled && (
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
            Preview fanfare
          </button>
        )}

        {note && (
          <p className="text-center text-xs font-cinzel text-[#c9a84c]">{note}</p>
        )}
      </div>
    </div>
  );
}
