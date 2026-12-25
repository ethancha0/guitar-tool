"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

const TABS = [
  { href: "/progress", label: "Practice" },
  { href: "/progress/recordings", label: "Recordings" },
];

export function ProgressTabs() {
  const path = usePathname();
  return (
    <nav aria-label="Progress" className="flex rounded-full bg-ink/[0.07] p-0.5 dark:bg-ink/[0.11]">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={path === t.href ? "page" : undefined}
          className={cn(
            "press flex h-10 items-center rounded-full px-4 text-[15px] font-semibold text-ink-muted focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent",
            path === t.href && "bg-segment text-ink shadow-sm",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
