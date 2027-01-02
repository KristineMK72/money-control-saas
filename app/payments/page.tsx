import { Suspense } from "react";
import PaymentsPageClient from "@/components/PaymentsPageClient";

export default function Page() {
  return (
    <Suspense
      fallback={
        <div
          className="min-h-screen flex items-center justify-center"
          style={{ background: "#1a0f0a" }}
        >
          <p className="font-cinzel" style={{ color: "#c9a84c" }}>
            Opening the Payment Hall…
          </p>
        </div>
      }
    >
      <PaymentsPageClient />
    </Suspense>
  );
}
