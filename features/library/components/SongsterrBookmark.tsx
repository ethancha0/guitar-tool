"use client";

import { buttonVariants } from "@/components/ui/Button";
import { bookmarkHref } from "@/lib/songsterr/bookmark";

/**
 * The way round Songsterr refusing to be asked from here: the player opens the song on
 * its own site, and a bookmark sends it over. `page` is where to look for it.
 */
export function SongsterrBookmark({ page }: { page: string }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-rule px-3.5 py-3 text-[13px] leading-5">
      <p className="text-[15px] font-semibold">Send it over from Songsterr instead</p>
      <ol className="flex list-decimal flex-col gap-1.5 pl-4">
        <li>
          Drag this button to your bookmarks bar, once:
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
            <a
              // React removes `javascript:` addresses, so this one is set past it.
              ref={(link) => {
                link?.setAttribute("href", bookmarkHref(`${window.location.origin}/library`));
              }}
              draggable
              className={buttonVariants({
                variant: "secondary",
                size: "sm",
                className: "cursor-grab",
              })}
            >
              Send to Fretly
            </a>
            <span className="text-ink-muted">No bar? Ctrl+Shift+B, or ⌘+Shift+B on a Mac.</span>
          </div>
        </li>
        <li>
          <a
            href={page}
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-accent hover:underline focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-accent"
          >
            Find the song on Songsterr
          </a>
          .
        </li>
        <li>Click the bookmark there. The song opens here.</li>
      </ol>
      <p className="text-ink-muted">
        With Songsterr Plus you can also download the Guitar Pro file there and choose it here.
        On a phone, only that works.
      </p>
    </div>
  );
}
