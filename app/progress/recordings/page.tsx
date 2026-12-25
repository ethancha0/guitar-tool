import { Suspense } from "react";
import { PageHeader } from "@/components/ui/PageHeader";
import { ProgressTabs } from "@/features/progress/components/ProgressTabs";
import { RecordingsBrowser } from "@/features/progress/components/RecordingsBrowser";

export default function RecordingsPage() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-5">
        <PageHeader title="Recordings" />
        <ProgressTabs />
      </div>
      {/* It reads the address: which song, which take. */}
      <Suspense fallback={<p className="text-ink-muted">Loading…</p>}>
        <RecordingsBrowser />
      </Suspense>
    </div>
  );
}
