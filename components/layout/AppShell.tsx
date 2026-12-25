"use client";

import { usePathname } from "next/navigation";
import { MotionConfig } from "motion/react";
import { PressFeedback } from "@/components/ui/PressFeedback";
import { cn } from "@/lib/cn";
import { TopBar } from "./TopBar";

/** Routes that take the whole window and draw their own `SongBar`. */
const IMMERSIVE = ["/player/", "/practice/", "/cuts/", "/progress/recordings/edit", "/progress/recordings/session"];

/** Pages with columns of their own, which use more of a large screen. */
const WIDE = ["/progress/recordings"];

/**
 * The chrome around every route. The content column is a flex column so
 * full-height routes can size their own scroll areas instead of scrolling the
 * whole page. The top bar floats, so pages scroll underneath it.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const immersive = IMMERSIVE.some((prefix) => pathname.startsWith(prefix));

  return (
    <MotionConfig reducedMotion="user">
      <PressFeedback />
      {immersive ? (
        // Practice is always dark, its loading and error screens included.
        <main
          className={cn(
            "flex h-dvh w-full flex-col overflow-hidden",
            pathname.startsWith("/practice/") && "dark bg-ground text-ink",
          )}
        >
          {children}
        </main>
      ) : (
        <div className="relative h-dvh w-full overflow-hidden bg-ground">
          <TopBar />
          <main className="h-full overflow-y-auto px-4 pb-16 pt-[calc(env(safe-area-inset-top)+88px)] md:px-12 md:pb-[72px] md:pt-28">
            <div className={cn("mx-auto w-full max-w-5xl", WIDE.includes(pathname) && "max-w-[1360px]")}>{children}</div>
          </main>
        </div>
      )}
    </MotionConfig>
  );
}
