"use client";

/**
 * The menu beside Record, and the short messages Record shows in the same
 * place. See docs/recording-studio-plan.md, step 1.
 */

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { CameraState } from "@/features/player/data/playAlong/useCamera";
import { folderLibrary, useFolder } from "@/features/player/data/playAlong/folder";
import { useInputMeter, type usePlayAlong } from "@/features/player/data/playAlong/usePlayAlong";
import { StartSession } from "@/features/sessions/components/SessionControls";
import { CameraSection } from "./CameraSection";
import { HeadphonesTip } from "./HeadphonesTip";
import { InputLevel, TOO_LOUD_TEXT } from "./InputLevel";

type PlayAlong = ReturnType<typeof usePlayAlong>;

const CARD =
  "glass glass-thick pointer-events-auto w-full rounded-xl px-5 py-4 md:w-[380px] max-h-[calc(100dvh-220px)] overflow-y-auto";

export function RecordOptions({
  pa,
  needsSetup,
  videoOn,
  camera,
  onVideo,
  onChangeInput,
  onSession,
  onClose,
}: {
  pa: PlayAlong;
  /** Record was never set up, so no input has been chosen or opened. */
  needsSetup: boolean;
  videoOn: boolean;
  camera: CameraState;
  onVideo: () => void;
  /** Opens setup: input, tuning and timing. */
  onChangeInput: () => void;
  /** Records everything until stopped; see docs/sessions.md. */
  onSession: () => void;
  onClose: () => void;
}) {
  const live = pa.inputStatus === "live";
  const failed = pa.inputStatus === "error";
  const { level, tooLoud } = useInputMeter(pa.input, live);
  const ref = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      // The button that opened it closes it by itself.
      if (!ref.current?.contains(t) && !t?.closest("[data-record-options]")) close.current();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, []);

  return (
    <section ref={ref} tabIndex={-1} aria-label="Recording options" className={`${CARD} outline-none`}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-bold tracking-[-0.02em]">Recording</h2>
        <Button variant="secondary" size="icon" aria-label="Close recording options" onClick={onClose} className="-mr-1">
          <X className="h-5 w-5" strokeWidth={2} />
        </Button>
      </div>

      <div className="mt-3 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">
            {needsSetup ? "No input chosen yet" : pa.inputName || (failed ? "Input not working" : "Your input")}
          </p>
          {failed && !needsSetup && (
            <p role="alert" className="text-[13px] leading-[18px] text-accent">
              {pa.inputError?.message}
            </p>
          )}
        </div>
        <Button variant="secondary" size="sm" onClick={onChangeInput}>
          {needsSetup ? "Set up" : "Change"}
        </Button>
      </div>
      {!needsSetup && !failed && <InputLevel level={level} live={live} tooLoud={tooLoud} className="mt-2" />}
      {!needsSetup && <HeadphonesTip input={pa.inputName} className="mt-3" />}

      {!needsSetup && pa.needsTiming && (
        <div className="mt-3 flex items-center justify-between gap-4 border-t border-rule pt-3">
          <p className="min-w-0 text-[13px] leading-[18px] text-ink-muted">
            <span className="block text-sm text-ink">Timing not measured</span>
            Your bass may sit slightly early or late against the song.
          </p>
          <Button variant="secondary" size="sm" onClick={onChangeInput}>
            Measure
          </Button>
        </div>
      )}

      <div className="mt-3 border-t border-rule pt-1">
        <CameraSection on={videoOn} camera={camera} onToggle={onVideo} />
      </div>
      {!needsSetup && <StartSession video={videoOn ? pa.settings.videoQuality : null} onStart={onSession} />}
      <FolderLine />
    </section>
  );
}

/** Where the next take will be kept, for someone who chose a folder. */
function FolderLine() {
  const folder = useFolder();
  if (folder.status === "ask") {
    return (
      <div className="mt-1 flex items-center justify-between gap-4 border-t border-rule pt-3">
        <p className="min-w-0 text-[13px] leading-[18px] text-ink-muted">
          <span className="block text-sm text-ink">Your {folder.name} folder is closed</span>
          Takes stay in this browser until you open it.
        </p>
        <Button variant="secondary" size="sm" onClick={() => void folderLibrary()?.open()}>
          Open
        </Button>
      </div>
    );
  }
  const text =
    folder.status === "missing"
      ? `Your ${folder.name} folder can’t be found, so takes stay in this browser.`
      : folder.status !== "ready"
        ? null
        : folder.save === "all"
          ? `Takes save to your ${folder.name} folder.`
          : `Pinned takes save to your ${folder.name} folder.`;
  return text && <p className="mt-1 border-t border-rule pt-3 text-[13px] leading-[18px] text-ink-muted">{text}</p>;
}

/** While recording: said once it happens, since the take can't be repaired after. */
export function TooLoudWarning({ input }: { input: PlayAlong["input"] }) {
  const { tooLoud } = useInputMeter(input, true);
  return (
    <div role="alert">
      {tooLoud && (
        <p className="glass glass-thick mb-3 ml-auto w-fit rounded-full px-4 py-2 text-sm font-semibold text-accent">
          {TOO_LOUD_TEXT}
        </p>
      )}
    </div>
  );
}

/** Record can't go ahead by itself: what happened, and what to do about it. */
export function RecordNotice({
  title,
  detail,
  action,
  onAction,
  onChangeInput,
  onClose,
}: {
  title: string;
  detail: string;
  action: string;
  onAction: () => void;
  onChangeInput: () => void;
  onClose: () => void;
}) {
  return (
    <section role="alert" className={CARD}>
      <div className="flex items-start justify-between gap-3">
        <h2 className="min-w-0 pt-1 text-[17px] font-semibold leading-6">{title}</h2>
        <Button variant="secondary" size="iconSm" aria-label="Close" onClick={onClose} className="-mr-1">
          <X className="h-4 w-4" strokeWidth={2} />
        </Button>
      </div>
      <p className="mt-1 text-sm leading-5 text-ink-muted">{detail}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" onClick={onChangeInput}>
          Change input
        </Button>
        <Button variant="secondary" size="sm" onClick={onAction}>
          {action}
        </Button>
      </div>
    </section>
  );
}
