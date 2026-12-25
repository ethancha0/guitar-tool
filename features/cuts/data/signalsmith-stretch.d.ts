/** The package has no types. Only what `stretchNode.ts` uses. */
declare module "signalsmith-stretch" {
  export interface StretchNode extends AudioWorkletNode {
    /** Seconds of delay when it works on live input. */
    latency(): Promise<number>;
    schedule(change: {
      output?: number;
      active?: boolean;
      semitones?: number;
      tonalityHz?: number;
    }): Promise<unknown>;
    configure(config: { preset?: "default" | "cheaper"; blockMs?: number }): Promise<unknown>;
  }
  const SignalsmithStretch: {
    (context: BaseAudioContext, options?: AudioWorkletNodeOptions): Promise<StretchNode>;
    /** Where the worklet loads its code from. */
    moduleUrl?: string;
  };
  export default SignalsmithStretch;
}
