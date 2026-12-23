import { cn } from "@/lib/cn";

/** A pill that is on or off. */
export function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cn("press h-11 rounded-full px-5 text-[15px] font-semibold", on ? "bg-ink text-paper" : "bg-ink/[0.07] text-ink")}>
      {children}
    </button>
  );
}
