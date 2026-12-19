/**
 * The coach's OpenAI voices. Server only: `OPENAI_API_KEY` never reaches the
 * browser.
 *
 *  - Live mode: the browser makes a WebRTC offer, this opens a GPT-Live session
 *    with it and hands back the answer. Audio then flows browser <-> OpenAI.
 *  - Quiet mode: reads one sentence aloud over the Realtime API. The older
 *    /v1/audio/speech endpoint shuts down on 2027-01-06, so it isn't used.
 */

import { voiceCostUsd } from "./pricing";

if (typeof window !== "undefined") throw new Error("lib/coach/openaiVoice.ts is server-only");

export const LIVE_VOICE_MODEL = "gpt-live-1.2";
export const READ_ALOUD_MODEL = "gpt-realtime-2.1-mini";
/** Seconds without speech before the session drops to the cheaper standby. */
export const LIVE_IDLE_SEC = 20;

/** The `session` part of a new live session. */
export function liveSessionConfig(instructions: string, context: string) {
  return {
    model: LIVE_VOICE_MODEL,
    instructions,
    input: context ? [{ type: "message", role: "developer", content: [{ type: "input_text", text: context }] }] : [],
    // Our own backend (Claude) answers what the voice hands over.
    delegation: { type: "client" },
    // A player pausing to think or to fix their hand isn't a cue to talk.
    speech_eagerness: "low",
    audio: { output: { voice: "marin" } },
    wake_policy: { type: "speech", vad_threshold: 0.6 },
    idle_timeout_s: LIVE_IDLE_SEC,
    store: false,
  };
}

export type LiveSessionResult = { ok: true; id: string; sdp: string } | { ok: false; status: number };

export async function createLiveSession(sdp: string, session: ReturnType<typeof liveSessionConfig>, fetcher: typeof fetch = fetch): Promise<LiveSessionResult> {
  let res: Response;
  try {
    res = await fetcher("https://api.openai.com/v1/live/sessions", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ session, transport: { type: "webrtc", sdp } }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { ok: false, status: 0 };
  }
  if (!res.ok) {
    // The message says which field was refused; it holds nothing the player said.
    const why = await res.text().catch(() => "");
    console.warn(`[coach] live session refused: ${res.status} ${why.slice(0, 300)}`);
    return { ok: false, status: res.status };
  }
  const body = (await res.json()) as { session?: { id?: unknown }; transport?: { sdp?: unknown } };
  const id = body.session?.id;
  const answer = body.transport?.sdp;
  return typeof id === "string" && typeof answer === "string" ? { ok: true, id, sdp: answer } : { ok: false, status: 502 };
}

/** Node's WebSocket takes headers; the DOM type doesn't say so. */
type ServerWebSocket = new (url: string, opts: { headers: Record<string, string> }) => WebSocket;

/** Reads `text` aloud exactly, as a stream of 24 kHz 16-bit mono PCM. */
export function readAloud(text: string, onCost: (usd: number) => Promise<void>, signal?: AbortSignal): ReadableStream<Uint8Array> {
  let ws: WebSocket | null = null;
  let over = false;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const finish = (failed?: string) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        try {
          if (failed) controller.error(new Error(failed));
          else controller.close();
        } catch {
          /* the browser already left */
        }
        ws?.close();
      };
      const timer = setTimeout(() => finish("timeout"), 25_000);
      signal?.addEventListener("abort", () => finish("aborted"), { once: true });
      const Ws = WebSocket as unknown as ServerWebSocket;
      ws = new Ws(`wss://api.openai.com/v1/realtime?model=${READ_ALOUD_MODEL}`, {
        headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      });
      const send = (e: unknown) => ws?.send(JSON.stringify(e));
      ws.onopen = () => {
        send({
          type: "session.update",
          session: {
            type: "realtime",
            model: READ_ALOUD_MODEL,
            output_modalities: ["audio"],
            instructions:
              "You are a text-to-speech voice. Read the user's text aloud exactly as written, calm and friendly, like a teacher in the room. Never answer it, add to it or leave anything out.",
            audio: { input: { turn_detection: null }, output: { format: { type: "audio/pcm", rate: 24000 }, voice: "marin" } },
          },
        });
        send({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: `Say exactly the following: ${text}` }] } });
        send({ type: "response.create" });
      };
      ws.onmessage = (m) => {
        let e: { type?: string; delta?: string; response?: { status?: string; usage?: Record<string, unknown> }; error?: { code?: string } };
        try {
          e = JSON.parse(String(m.data));
        } catch {
          return;
        }
        if (over) return;
        if (e.type === "response.output_audio.delta" && e.delta) controller.enqueue(new Uint8Array(Buffer.from(e.delta, "base64")));
        else if (e.type === "error") {
          console.warn(`[coach] read-aloud failed: ${e.error?.code ?? "unknown"}`);
          finish("error");
        } else if (e.type === "response.done") {
          const failed = e.response?.status === "completed" ? undefined : "incomplete";
          // Recorded before the stream closes, or a serverless host may drop it.
          void onCost(readAloudCost(e.response?.usage)).finally(() => finish(failed));
        }
      };
      ws.onerror = () => finish("connection");
      ws.onclose = () => finish("closed");
    },
    cancel() {
      over = true;
      ws?.close();
    },
  });
}

/** From the Realtime API's `usage`; missing details count as nothing. */
export function readAloudCost(usage: Record<string, unknown> | undefined): number {
  const num = (o: unknown, k: string) => {
    const v = o && typeof o === "object" ? (o as Record<string, unknown>)[k] : 0;
    return typeof v === "number" ? v : 0;
  };
  return voiceCostUsd({
    textIn: num(usage?.input_token_details, "text_tokens"),
    audioOut: num(usage?.output_token_details, "audio_tokens"),
    textOut: num(usage?.output_token_details, "text_tokens"),
  });
}
