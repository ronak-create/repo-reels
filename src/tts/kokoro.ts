import { env } from "@huggingface/transformers";
import { KokoroTTS } from "kokoro-js";
import { log } from "../lib/log.js";
import { ensureDir, paths } from "../lib/paths.js";
import { writeWavMono } from "../lib/wav.js";
import type { TTSProvider } from "./provider.js";
import { voiceDefaults } from "../config/brand.js";

const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
/** Silence between sentences; Kokoro's own sentence ends are a little abrupt for narration. */
const SENTENCE_GAP_S = 0.18;

type KokoroVoice = NonNullable<NonNullable<Parameters<KokoroTTS["generate"]>[1]>["voice"]>;

let model: Promise<KokoroTTS> | null = null;

function load(): Promise<KokoroTTS> {
  if (!model) {
    // Keep the model inside the project (.cache/kokoro): no paths with spaces, easy to delete.
    env.cacheDir = paths.kokoro;
    model = (async () => {
      await ensureDir(paths.kokoro);
      const t = Date.now();
      const m = await KokoroTTS.from_pretrained(MODEL, { dtype: "q8", device: "cpu" });
      log.info(`Kokoro model loaded (${((Date.now() - t) / 1000).toFixed(1)}s)`);
      return m;
    })();
  }
  return model;
}

/** Split into sentences so each chunk stays well under Kokoro's ~510-phoneme context. */
export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+(?=["'(\[]?[A-Z0-9])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export const kokoroProvider: TTSProvider = {
  id: "kokoro",
  defaultVoice: voiceDefaults.kokoroVoice,
  defaultSpeed: voiceDefaults.kokoroSpeed,
  async ensureReady() {
    await load();
  },
  async synthesize({ text, voice, speed, outFile }) {
    const tts = await load();
    if (!(voice in tts.voices)) {
      throw new Error(`Unknown Kokoro voice "${voice}". Available: ${Object.keys(tts.voices).join(", ")}`);
    }
    const parts: Float32Array[] = [];
    let sampleRate = 24000;
    for (const sentence of splitSentences(text)) {
      const audio = await tts.generate(sentence, { voice: voice as KokoroVoice, speed });
      sampleRate = audio.sampling_rate;
      parts.push(audio.audio as Float32Array);
      parts.push(new Float32Array(Math.round(sampleRate * SENTENCE_GAP_S)));
    }
    parts.pop(); // no gap after the last sentence
    const total = parts.reduce((n, p) => n + p.length, 0);
    const joined = new Float32Array(total);
    let o = 0;
    for (const p of parts) {
      joined.set(p, o);
      o += p.length;
    }
    await writeWavMono(outFile, joined, sampleRate);
  },
};

export async function kokoroVoices(): Promise<string[]> {
  return Object.keys((await load()).voices);
}
