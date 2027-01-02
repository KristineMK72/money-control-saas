"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Legacy route: older Post Office UI lived here and forced is_monthly on debts,
 * which broke biweekly items. Canonical ledger is /bills (BillsPageClient).
 */
export default function IncomePlanRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/bills");
  }, [router]);
  return (
    <div className="min-h-screen flex items-center justify-center" style={{ background: "#1a0f0a" }}>
      <p className="font-cinzel" style={{ color: "#c9a84c" }}>Opening the Post Office…</p>
    </div>
  );
}
