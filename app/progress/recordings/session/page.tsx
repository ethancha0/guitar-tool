import { Suspense } from "react";
import { SessionPage } from "@/features/sessions/components/SessionPage";

export default function RecordedSessionPage() {
  return (
    // It reads the address: which session.
    <Suspense fallback={<p className="p-8 text-ink-muted">Loading…</p>}>
      <SessionPage />
    </Suspense>
  );
}
