/**
 * Forwards microphone/interface samples to the main thread, stamped with the
 * AudioContext time of each block so plucks share a clock with the song.
 * Nothing is written to the output, so the player's own bass is never played
 * back through the speakers (use the interface's direct monitoring instead).
 *
 * Each block also carries every input's peak, which is how "auto" finds the one
 * with the bass (`inputLevel.ts`).
 */
class BassCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    // An input's index, -1 = average them all, -2 = the louder one, block by block.
    this.channel = -1;
    this.port.onmessage = (e) => {
      if (e.data && typeof e.data.channel === "number") this.channel = e.data.channel;
    };
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const n = input[0].length;
    const out = new Float32Array(n);
    const peaks = [];
    let loudest = 0;
    for (let c = 0; c < input.length; c++) {
      let peak = 0;
      for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(input[c][i]));
      peaks.push(peak);
      if (peak > peaks[loudest]) loudest = c;
    }
    const channel = this.channel === -2 ? loudest : this.channel;
    if (channel >= 0 && channel < input.length) {
      out.set(input[channel]);
    } else {
      for (let c = 0; c < input.length; c++) {
        const ch = input[c];
        for (let i = 0; i < n; i++) out[i] += ch[i] / input.length;
      }
    }
    this.port.postMessage({ time: currentTime, samples: out, peaks }, [out.buffer]);
    return true;
  }
}

registerProcessor("bass-capture", BassCapture);
