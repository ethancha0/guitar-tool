"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import type { FretCalibration, HandReading, NeckFrame, Point } from "../data/posture";
import { fretDistance, ghostTargets, HAND_CHECKS, neckHalfWidth } from "../data/posture";
import { Button } from "@/components/ui/Button";

/**
 * The camera, mirrored like a mirror, with what the coach sees drawn on top:
 * the neck line and frets from the calibration, the fretting fingertips, and
 * the ghost guide. In calibration mode, two taps set the nut and the 12th fret.
 * With the hand checks off it is only the picture.
 */
export function CameraView({
  stream,
  videoRef,
  neck,
  hand,
  guide,
  onCalibrated,
  calibrating,
  setCalibrating,
  bare = false,
}: {
  stream: MediaStream | null;
  videoRef: RefObject<HTMLVideoElement | null>;
  neck: NeckFrame | null;
  hand: HandReading | null;
  guide: { string: number; fret: number } | null;
  onCalibrated: (cal: FretCalibration) => void;
  calibrating: boolean;
  setCalibrating: (v: boolean) => void;
  /** During a lesson: the picture only, no fret marking. */
  bare?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [taps, setTaps] = useState<Point[]>([]);

  useEffect(() => {
    const v = videoRef.current;
    if (v && v.srcObject !== stream) v.srcObject = stream;
  }, [stream, videoRef]);
  useEffect(() => setTaps([]), [calibrating]);

  // Redraw the overlay about 15 times a second.
  useEffect(() => {
    const id = window.setInterval(() => {
      const v = videoRef.current;
      const c = canvasRef.current;
      if (!v || !c || !v.videoWidth) return;
      if (c.width !== v.videoWidth) {
        c.width = v.videoWidth;
        c.height = v.videoHeight;
      }
      const g = c.getContext("2d");
      if (!g) return;
      g.clearRect(0, 0, c.width, c.height);
      const lw = Math.max(2, c.width / 400);
      // The framing box: where the fretting hand should be.
      if (HAND_CHECKS && !neck && !bare) {
        g.strokeStyle = "rgba(255,255,255,0.7)";
        g.setLineDash([10, 8]);
        g.lineWidth = lw;
        g.strokeRect(c.width * 0.05, c.height * 0.3, c.width * 0.55, c.height * 0.45);
        g.setLineDash([]);
      }
      for (const t of taps) dot(g, t, lw * 4, "rgba(255,115,82,0.95)");
      if (neck) {
        const at = (s: number, t: number) => ({
          x: neck.origin.x + neck.along.x * s + neck.across.x * t,
          y: neck.origin.y + neck.along.y * s + neck.across.y * t,
        });
        g.strokeStyle = "rgba(255,255,255,0.5)";
        g.lineWidth = lw;
        for (let f = 0; f <= 15; f++) {
          const s = fretDistance(neck, f);
          const h = neckHalfWidth(neck, s);
          const a = at(s, -h);
          const b = at(s, h);
          g.beginPath();
          g.moveTo(a.x, a.y);
          g.lineTo(b.x, b.y);
          g.stroke();
        }
        for (const side of [-1, 1]) {
          g.beginPath();
          for (let k = 0; k <= 20; k++) {
            const s = (fretDistance(neck, 15) * k) / 20;
            const p = at(s, side * neckHalfWidth(neck, s));
            if (k) g.lineTo(p.x, p.y);
            else g.moveTo(p.x, p.y);
          }
          g.stroke();
        }
        if (guide) {
          for (const { at: p } of ghostTargets(neck, guide.string, guide.fret)) {
            dot(g, p, lw * 5, "rgba(80,200,255,0.55)");
          }
        }
        if (hand?.ok) {
          for (const f of hand.fingers) {
            const p = at(f.s, (f.t * hand.topSign));
            const flagged = hand.flags.some((x) => x.finger === f.finger);
            dot(g, p, lw * 3, flagged ? "rgba(255,80,160,0.95)" : f.onNeck ? "rgba(40,200,140,0.95)" : "rgba(255,255,255,0.8)");
          }
        }
      }
    }, 66);
    return () => window.clearInterval(id);
  }, [neck, hand, guide, taps, videoRef, bare]);

  const onTap = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!calibrating) return;
    const v = videoRef.current;
    if (!v?.videoWidth) return;
    const r = e.currentTarget.getBoundingClientRect();
    // The view is mirrored, so flip x back into the video's own pixels.
    const x = v.videoWidth * (1 - (e.clientX - r.left) / r.width);
    const y = v.videoHeight * ((e.clientY - r.top) / r.height);
    const next = [...taps, { x, y }];
    if (next.length < 2) {
      setTaps(next);
      return;
    }
    setTaps([]);
    setCalibrating(false);
    onCalibrated({ nut: next[0], twelfth: next[1], width: v.videoWidth, height: v.videoHeight });
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="relative overflow-hidden rounded-lg bg-black" onPointerDown={onTap} style={{ cursor: calibrating ? "crosshair" : undefined }}>
        <video ref={videoRef} autoPlay playsInline muted className={bare ? "block max-h-[52vh] w-full -scale-x-100 object-contain" : "block w-full -scale-x-100"} />
        <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full -scale-x-100 object-contain" />
        {calibrating && (
          <p className="absolute inset-x-0 top-0 bg-black/60 p-2 text-center text-sm font-semibold text-white">
            {taps.length === 0 ? "Tap the nut, on the middle of the neck." : "Now tap the 12th fret (the double dots)."}
          </p>
        )}
        {!stream && <p className="absolute inset-0 grid place-items-center text-sm text-white/80">Camera off</p>}
      </div>
      {!HAND_CHECKS && !bare && <p className="text-[13px] text-ink-muted">Get both hands and the whole neck in the picture.</p>}
      {HAND_CHECKS && !bare && (
      <div className="flex items-center gap-2">
        <Button size="sm" variant="secondary" disabled={!stream} onClick={() => setCalibrating(!calibrating)}>
          {calibrating ? "Cancel" : neck ? "Mark the frets again" : "Mark the frets"}
        </Button>
        <p className="text-[13px] text-ink-muted">
          {hand?.ok ? "Fretting hand found." : neck ? "Put your fretting hand on the neck." : "Fit your fretting hand and the neck in the box, then mark the frets."}
        </p>
      </div>
      )}
    </div>
  );
}

function dot(g: CanvasRenderingContext2D, p: Point, r: number, color: string) {
  g.fillStyle = color;
  g.beginPath();
  g.arc(p.x, p.y, r, 0, Math.PI * 2);
  g.fill();
}
