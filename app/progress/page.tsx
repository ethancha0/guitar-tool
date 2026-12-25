import { PageHeader } from "@/components/ui/PageHeader";
import { ProgressOverview } from "@/features/progress/components/ProgressOverview";
import { ProgressTabs } from "@/features/progress/components/ProgressTabs";

export default function ProgressPage() {
  return (
    <div className="flex flex-col gap-6 md:gap-8">
      <PageHeader title="Progress" subtitle="When you practised, and how it went." />
      <div className="flex">
        <ProgressTabs />
      </div>
      <ProgressOverview />
    </div>
  );
}
