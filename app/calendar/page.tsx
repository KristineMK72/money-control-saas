"use client";

import { useEffect, useMemo, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import BenBubble from "@/components/BenBubble";
import { BenEngine } from "@/lib/ben/engine";
import { clampMoney, money } from "@/lib/money/math";
import { currentMonthStartISO } from "@/lib/money/dates";
import {
  normalizeFrequency,
  expandObligationDates,
  detectIncomeCadence,
  expandProjectedIncome,
  monthlyMultiplier,
  type PayFrequency,
} from "@/lib/money/recurring";

// TEMP NOTE: full file restore in progress - this is a partial marker
export default function CalendarPage() {
  return (
    <div className="min-h-screen flex items-center justify-center p-6" style={{ background: "#1a0f0a", color: "#c9a84c" }}>
      <div className="max-w-lg text-center space-y-4">
        <h1 className="text-2xl font-bold">Calendar</h1>
        <p className="text-sm" style={{ color: "#9a7d5a" }}>
          Restoring full calendar with bill names and biweekly support. Please hard-refresh in a minute.
        </p>
        <a href="/dashboard" className="underline" style={{ color: "#c9a84c" }}>Back to dashboard</a>
      </div>
    </div>
  );
}
