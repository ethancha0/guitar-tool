import { PageHeader } from "@/components/ui/PageHeader";
import { ProgressTabs } from "@/features/progress/components/ProgressTabs";
import { RecordingsBrowser } from "@/features/progress/components/RecordingsBrowser";

export default function RecordingsPage() {
  return (
    <div className="flex flex-col gap-6 md:gap-8">
      <PageHeader title="Recordings" subtitle="Every take you’ve kept, by song." />
      <div className="flex">
        <ProgressTabs />
      </div>
      <RecordingsBrowser />
    </div>
  );
}
