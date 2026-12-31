/**
 * A text-to-speech backend. To add one: implement this interface in src/tts/<name>.ts and
 * register it in src/tts/registry.ts (see README "Adding a TTS provider").
 */
export interface TTSProvider {
  /** Stable id, used in spec.json `ttsProvider` and in cache keys. */
  readonly id: string;
  readonly defaultVoice: string;
  /** Speaking rate when the spec sets none. */
  readonly defaultSpeed: number;
  /** Part of the cache key: raise it when the same request starts to sound different. */
  readonly revision?: string;
  /** Throws a UserError explaining what's missing (API key, model, …) if the provider can't run. */
  ensureReady(): Promise<void>;
  /** Synthesize `text` with `voice` and write a WAV file (any sample rate) to `outFile`. */
  synthesize(req: { text: string; voice: string; speed: number; outFile: string }): Promise<void>;
  /** Turn the raw take into the final 48kHz mono voice-over (default: loudness normalisation only). */
  finish?(input: string, output: string): Promise<void>;
}
