import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { buttonVariants } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { FolderSettings } from "@/features/progress/components/FolderSettings";

export default function RecordingsFolderPage() {
  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/progress/recordings"
        aria-label="Back to recordings"
        className={buttonVariants({ variant: "glass", size: "icon", className: "self-start" })}
      >
        <ChevronLeft className="h-6 w-6" strokeWidth={2} />
      </Link>
      <PageHeader title="Recordings folder" subtitle="Your takes are normal files you own. They never upload." />
      <FolderSettings />
    </div>
  );
}
