"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronLeft, Music, Scissors } from "lucide-react";
import { buttonVariants } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

const VIEWS = [
  { id: "score", label: "Score", path: "player" },
  { id: "practice", label: "Practice", path: "practice" },
] as const;

type View = (typeof VIEWS)[number]["id"];

/**
 * Controls for a single song, floating in glass groups: back to the library and
 * the page's own `leading` control, the title, then the Score/Practice switch
 * and `actions`. Has no background, so a page can scroll under it. The switch is
 * hidden on phones because practice is played on a keyboard.
 */
export function SongBar({
  songId,
  title,
  subtitle,
  mobileSubtitle,
  view,
  cutId,
  leading,
  actions,
}: {
  songId: string;
  title: string;
  subtitle: string;
  mobileSubtitle?: string;
  /** Which of the switch's two pages this is. None on the cuts page, so neither is lit. */
  view?: View;
  /** The cut in the player, so the cuts page opens on it. */
  cutId?: string;
  leading?: React.ReactNode;
  /** Icon buttons, drawn together in one glass capsule. */
  actions?: React.ReactNode;
}) {
  const cutsHref = `/cuts/${encodeURIComponent(songId)}${cutId ? `?cut=${encodeURIComponent(cutId)}` : ""}`;
  return (
    <header className="relative z-20 grid shrink-0 grid-cols-[48px_minmax(0,1fr)_48px] items-center gap-3 px-3 pb-2 pt-[calc(env(safe-area-inset-top)+10px)] md:grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)] md:px-5 md:pt-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <Link
          href="/library"
          aria-label="Back to library"
          title="Library"
          className={buttonVariants({
            variant: "glass",
            size: "icon",
            className: "h-12 w-12",
          })}
        >
          <ChevronLeft className="-ml-0.5 h-6 w-6" strokeWidth={2} />
        </Link>
        {leading}
      </div>

      <div className="min-w-0 text-center">
        <h1 className="truncate text-[17px] font-semibold leading-[22px] tracking-[-0.015em]">
          {title}
        </h1>
        <p className="truncate text-[13px] leading-[18px] text-ink-muted">
          <span className={cn(mobileSubtitle && "hidden md:inline")}>
            {subtitle}
          </span>
          {mobileSubtitle && (
            <span className="md:hidden">{mobileSubtitle}</span>
          )}
        </p>
      </div>

      {/* On a phone there is room for one: the cuts, or the way back from them. */}
      <Link
        href={view ? cutsHref : `/player/${encodeURIComponent(songId)}`}
        aria-label={view ? "Cuts of this song" : "Whole song"}
        className={buttonVariants({ variant: "glass", size: "icon", className: "h-12 w-12 md:hidden" })}
      >
        {view ? <Scissors className="h-5 w-5" strokeWidth={2} /> : <Music className="h-5 w-5" strokeWidth={2} />}
      </Link>

      <div className="hidden items-center justify-end gap-2.5 md:flex">
        {actions && (
          <div className="glass flex h-12 items-center rounded-full px-0.5">
            {actions}
          </div>
        )}
        {view && (
          <Link
            href={cutsHref}
            title={cutId ? "Edit this cut" : "Make a shorter version of this song"}
            className={buttonVariants({ variant: "glass", className: "h-12 px-[18px] text-sm font-semibold" })}
          >
            {cutId ? "Edit cut" : "Cuts"}
          </Link>
        )}
        <Link
          href={`/coach?song=${encodeURIComponent(songId)}`}
          title="Practise this song with the coach"
          className={buttonVariants({ variant: "glass", className: "h-12 px-[18px] text-sm font-semibold" })}
        >
          Coach
        </Link>
        <ViewSwitch songId={songId} view={view} />
      </div>
    </header>
  );
}

/**
 * Segmented control between the two pages. The thumb slides on the click rather
 * than waiting for the next page, which can take a moment to load.
 */
function ViewSwitch({ songId, view }: { songId: string; view?: View }) {
  const [shown, setShown] = useState(view);

  return (
    <nav
      aria-label="Song view"
      className="glass grid h-12 grid-cols-2 rounded-full p-1"
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-full bg-ink/10 transition-[translate] duration-500 [transition-timing-function:var(--spring-snappy)] motion-reduce:transition-none dark:bg-ink/[0.17]",
          shown === "practice" && "[translate:100%_0]",
          !shown && "invisible",
        )}
      />
      {VIEWS.map(({ id, label, path }) => (
        <Link
          key={id}
          href={`/${path}/${songId}`}
          aria-current={id === view ? "page" : undefined}
          onClick={(e) => {
            // A modified click opens another tab; this page stays put.
            if (!e.metaKey && !e.ctrlKey && !e.shiftKey) setShown(id);
          }}
          className={cn(
            "press flex items-center justify-center rounded-full px-[18px] text-sm font-semibold focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent",
            id !== shown && "text-ink-muted",
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
