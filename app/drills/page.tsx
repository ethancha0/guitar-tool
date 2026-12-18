import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { CHECK_NAME } from "@/features/player/data/playAlong/takeAnalysis";
import { DRILL_IDS, DRILLS } from "@/features/drills/data/drills";

export default function DrillsPage() {
  return (
    <div className="flex flex-col gap-6 md:gap-11">
      <PageHeader title="Drills" subtitle="Short exercises against a click. Each one grades the thing it works on." />
      <ul className="flex flex-col gap-3">
        {DRILL_IDS.map((id) => {
          const d = DRILLS[id];
          return (
            <li key={id}>
              <Link
                href={`/drills/${id}`}
                className="press flex items-center gap-4 rounded-lg border border-rule p-4 hover:bg-ink/[0.03] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[17px] font-semibold">{d.title}</span>
                  <span className="block text-[15px] text-ink-muted">{d.does}</span>
                  <span className="mt-1 block text-[13px] text-ink-muted">
                    Grades: {d.graded.map((c) => CHECK_NAME[c].toLowerCase()).join(" and ")}
                  </span>
                </span>
                <ChevronRight className="h-5 w-5 shrink-0 text-ink-muted" />
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
