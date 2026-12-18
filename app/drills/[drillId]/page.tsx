import { notFound } from "next/navigation";
import { DrillStage } from "@/features/drills/components/DrillStage";
import { DRILL_IDS, type DrillId } from "@/features/drills/data/drills";

export default async function DrillPage({ params }: { params: Promise<{ drillId: string }> }) {
  const { drillId } = await params;
  if (!DRILL_IDS.includes(drillId as DrillId)) notFound();
  return <DrillStage id={drillId as DrillId} />;
}
