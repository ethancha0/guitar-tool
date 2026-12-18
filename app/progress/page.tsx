import { PageHeader } from "@/components/ui/PageHeader";
import { ProgressOverview } from "@/features/progress/components/ProgressOverview";

export default function ProgressPage() {
  return (
    <div className="flex flex-col gap-6 md:gap-11">
      <PageHeader title="Progress" subtitle="How clean and how fast, take by take." />
      <ProgressOverview />
    </div>
  );
}
