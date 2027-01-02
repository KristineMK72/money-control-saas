"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Forecast surface temporarily routes to the calendar until the full forecast UI is restored. */
export default function ForecastPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/calendar");
  }, [router]);
  return (
    <div className="min-h-screen flex items-center justify-center" style={{ background: "#1a0f0a" }}>
      <p className="font-cinzel" style={{ color: "#c9a84c" }}>Opening the almanac…</p>
    </div>
  );
}
