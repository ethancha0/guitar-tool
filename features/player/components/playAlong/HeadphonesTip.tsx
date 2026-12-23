import { isOpenMic } from "@/features/player/data/playAlong/recordSetup";
import { cn } from "@/lib/cn";

/** Shown when the input is a microphone: it hears the song from the speakers. */
export function HeadphonesTip({ input, className }: { input: string; className?: string }) {
  if (!isOpenMic(input)) return null;
  return (
    <p role="status" className={cn("rounded-md bg-accent-wash px-4 py-2.5 text-[13px] leading-[18px] text-accent", className)}>
      Wear headphones. This microphone also picks up the song from your speakers. Plugging your
      bass into an interface avoids it.
    </p>
  );
}
