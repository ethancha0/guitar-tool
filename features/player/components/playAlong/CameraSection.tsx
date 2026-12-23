"use client";

import { useEffect, useRef } from "react";
import { SwitchRow } from "@/components/ui/Switch";
import type { CameraState } from "@/features/player/data/playAlong/useCamera";
import { cn } from "@/lib/cn";

/** The Record video switch, and the camera's live picture to line yourself up. */
export function CameraSection({
  on,
  camera,
  onToggle,
}: {
  on: boolean;
  camera: CameraState;
  onToggle: () => void;
}) {
  const detail = !on
    ? "Off: sound only"
    : camera.status === "error"
      ? camera.error ?? "Couldn’t open the camera."
      : camera.status === "live"
        ? "Films you with each take. Saved with the take on this device."
        : "Opening the camera…";
  return (
    <section aria-label="Camera">
      <SwitchRow label="Record video" detail={detail} checked={on} onChange={onToggle} />
      {on && camera.stream && (
        <div className="mb-2 mt-1">
          <LivePreview stream={camera.stream} />
        </div>
      )}
    </section>
  );
}

/** Mirrored, like a selfie camera: moving your hand right moves it right. */
export function LivePreview({ stream, className }: { stream: MediaStream; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    void el.play().catch(() => undefined);
    return () => {
      el.srcObject = null;
    };
  }, [stream]);
  return (
    <video
      ref={ref}
      muted
      playsInline
      aria-label="Camera preview"
      className={cn("aspect-video w-full -scale-x-100 rounded-md bg-black object-cover", className)}
    />
  );
}
