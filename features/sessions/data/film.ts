"use client";

/** The camera during a session, and cutting a clip's picture out of its film. */

import { videoBits } from "@/features/player/data/playAlong/cameraQuality";
import { CAMERA_TYPES, pickVideoType, type RecordingVideo } from "@/features/player/data/playAlong/videoTake";
import { memoryFile } from "@/features/progress/data/shareTakes";
import { videoFor, videoSecAt, type Session, type Span } from "./session";
import type { SessionRecorder } from "./sessionRecorder";

const PIECE_MS = 4000;
/** A clip can only begin at a whole frame, so its picture starts up to this much early. */
const KEY_FRAME_MS = 2000;

/** Films into `to` until stopped, or until the camera goes. The promise is for its last piece. */
export function filmSession(camera: MediaStream, to: SessionRecorder): () => Promise<void> {
  const track = camera.getVideoTracks().find((t) => t.readyState === "live");
  if (!track) return async () => undefined;
  const mimeType = pickVideoType(CAMERA_TYPES);
  let rec: MediaRecorder;
  try {
    rec = new MediaRecorder(camera, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: videoBits(track.getSettings()),
      videoKeyFrameIntervalDuration: KEY_FRAME_MS,
    } as MediaRecorderOptions);
  } catch (err) {
    console.warn("[session] could not record the camera", err);
    return async () => undefined;
  }
  let stream = 0;
  let over = () => undefined as void;
  const ended = new Promise<void>((r) => (over = r));
  rec.onstart = () => {
    stream = to.startFilm(rec.mimeType || mimeType || "video/webm");
  };
  rec.ondataavailable = (e) => stream && to.film(stream, e.data);
  rec.onstop = over;
  rec.onerror = over;
  try {
    rec.start(PIECE_MS);
  } catch (err) {
    console.warn("[session] could not start the camera recording", err);
    return async () => undefined;
  }
  return () => {
    if (rec.state !== "inactive") rec.stop();
    return ended;
  };
}

/** The picture for a stretch of the session, copied without loss, or null when it wasn't filmed. */
export async function cutFilm(session: Session, films: ReadonlyMap<number, Blob>, span: Span): Promise<RecordingVideo | null> {
  const v = videoFor(session, span);
  const film = v && films.get(v.stream);
  if (!v || !film?.size) return null;
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BlobSource(film), formats: mb.ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  const codec = await track?.getCodec();
  if (!track || !codec) return null;
  const zero = await track.getFirstTimestamp();
  const from = zero + videoSecAt(session, v, span.from);
  const to = zero + videoSecAt(session, v, span.to);
  const packets = new mb.EncodedPacketSink(track);
  const first = from > zero ? await packets.getKeyPacket(from, { verifyKeyPackets: true }) : await packets.getFirstPacket();
  if (!first || first.timestamp >= to) return null;

  const webm = v.mimeType.startsWith("video/webm");
  const file = memoryFile();
  const output = new mb.Output({
    format: webm ? new mb.WebMOutputFormat() : new mb.Mp4OutputFormat({ fastStart: false }),
    target: new mb.StreamTarget(file.out as WritableStream, { chunked: true }),
  });
  const out = new mb.EncodedVideoPacketSource(codec);
  output.addVideoTrack(out, { rotation: await track.getRotation() });
  await output.start();
  try {
    const decoderConfig = (await track.getDecoderConfig()) ?? undefined;
    let meta = decoderConfig && { decoderConfig };
    for await (const p of packets.packets(first)) {
      if (p.timestamp >= to) break;
      await out.add(p.clone({ timestamp: p.timestamp - first.timestamp }), meta);
      meta = undefined;
    }
    await output.finalize();
  } catch (err) {
    await output.cancel().catch(() => undefined);
    throw err;
  }
  return { blob: file.blob(v.mimeType.split(";")[0]), mimeType: v.mimeType, startSec: first.timestamp - from };
}
