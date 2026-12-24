import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/PageHeader";
import { CoachLab } from "@/features/coach/components/CoachLab";

export const metadata: Metadata = { title: "Coach lab", robots: { index: false } };

/** For whoever works on the coach, so it isn't on the live site: only previews and `next dev`. */
export default function CoachLabPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return (
    <div className="flex flex-col gap-6 md:gap-9">
      <PageHeader title="Coach lab" subtitle="Move the played notes around and see if the coach judges them fairly." />
      <CoachLab />
    </div>
  );
}
