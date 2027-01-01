"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export default function DebtPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/bills");
  }, [router]);
  return (
    <div className="min-h-screen flex items-center justify-center" style={{ background: "#1a0f0a" }}>
      <p className="font-cinzel" style={{ color: "#c9a84c" }}>Opening Post Office…</p>
    </div>
  );
}
