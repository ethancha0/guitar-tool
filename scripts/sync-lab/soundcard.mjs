// A sound card that exists only in software (PulseAudio, so Linux), to record what would
// come out of the speakers.
import { spawn } from "node:child_process";
import { closeSync, constants, mkdtempSync, openSync, readSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const RATE = 48000;
const BYTES = 8; // two channels of 32-bit floats
const FORMAT = ["format=float32le", `rate=${RATE}`, "channels=2"];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * `slow` puts about 150 ms between the browser and the speaker, as Bluetooth does, and
 * the browser is told so.
 */
export async function openSoundCard({ slow }) {
  const dir = mkdtempSync(path.join(tmpdir(), "sync-lab-card-"));
  const server = `unix:${dir}/native`;
  const load = [
    `module-native-protocol-unix auth-anonymous=1 socket=${dir}/native`,
    `module-null-sink sink_name=out ${FORMAT.join(" ")}`,
    `module-pipe-sink sink_name=slow file=${dir}/slow ${FORMAT.join(" ")}`,
  ];
  const card = spawn(
    "pulseaudio",
    ["-n", "--daemonize=no", "--exit-idle-time=-1", "--log-level=error", ...load.map((m) => `--load=${m}`)],
    { env: { ...process.env, XDG_RUNTIME_DIR: dir, PULSE_RUNTIME_PATH: dir, HOME: dir }, stdio: "ignore" },
  );
  let missing = false;
  card.on("error", () => (missing = true));
  await wait(1000);
  if (missing) throw new Error("PulseAudio is needed: apt-get install -y pulseaudio pulseaudio-utils");

  return {
    env: { PULSE_SERVER: server, PULSE_SINK: slow ? "slow" : "out" },
    record: () => (slow ? emptyPipe(path.join(dir, "slow")) : listen(server)),
    close: () => {
      card.kill();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function recording(stop) {
  const chunks = [];
  let bytes = 0;
  return {
    add(chunk) {
      chunks.push(chunk);
      bytes += chunk.length;
    },
    seconds: () => bytes / BYTES / RATE,
    /** Everything heard so far, left and right taking turns. */
    async stop() {
      await wait(300);
      stop();
      const all = Buffer.concat(chunks);
      return new Float32Array(all.buffer.slice(all.byteOffset, all.byteOffset + bytes - (bytes % BYTES)));
    },
  };
}

function listen(server) {
  const args = ["-s", server, "-d", "out.monitor", "--format=float32le", `--rate=${RATE}`, "--channels=2", "--latency-msec=20"];
  const parec = spawn("parec", args);
  const heard = recording(() => parec.kill());
  parec.stdout.on("data", heard.add);
  return heard;
}

/** Plays the pipe as a speaker would: at its own pace, so what waits in it comes out later. */
function emptyPipe(file) {
  const pipe = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  const started = performance.now();
  let played = 0;
  const timer = setInterval(() => {
    const due = Math.floor(((performance.now() - started) / 1000) * RATE) - played;
    const chunk = Buffer.alloc(due * BYTES);
    try {
      readSync(pipe, chunk, 0, chunk.length, null);
    } catch {
      // Nothing in it: silence.
    }
    played += due;
    heard.add(chunk);
  }, 2);
  const heard = recording(() => {
    clearInterval(timer);
    closeSync(pipe);
  });
  return heard;
}
