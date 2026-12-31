import path from "node:path";
import { rm } from "node:fs/promises";
import { writeFileAtomic } from "../lib/cache.js";
import { env } from "../lib/env.js";
import { UserError } from "../lib/log.js";
import { runOk } from "../lib/exec.js";
import type { TTSProvider } from "./provider.js";

const API = "https://api.elevenlabs.io/v1";
const MODEL_ID = "eleven_multilingual_v2";

/** Optional paid provider: only used when ELEVENLABS_API_KEY is set AND spec.ttsProvider is "elevenlabs". */
export const elevenLabsProvider: TTSProvider = {
  id: "elevenlabs",
  /** "George", a stock ElevenLabs voice. Set spec.voice to any voice id from your ElevenLabs library. */
  defaultVoice: "JBFqnCBsd6RMkjVDRZzb",
  defaultSpeed: 1.15,
  async ensureReady() {
    if (!env.elevenLabsKey) {
      throw new UserError(
        `spec.json selects "ttsProvider": "elevenlabs", but ELEVENLABS_API_KEY is not set.`,
        `Add ELEVENLABS_API_KEY to .env, or remove "ttsProvider" from spec.json to use local Kokoro.`,
      );
    }
  },
  async synthesize({ text, voice, speed, outFile }) {
    await this.ensureReady();
    const res = await fetch(`${API}/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
      method: "POST",
      headers: { "xi-api-key": env.elevenLabsKey!, "Content-Type": "application/json", Accept: "audio/mpeg" },
      // ElevenLabs accepts speed 0.7-1.2.
      body: JSON.stringify({ text, model_id: MODEL_ID, voice_settings: { speed: Math.min(1.2, Math.max(0.7, speed)) } }),
    });
    if (res.status === 401) throw new UserError("ElevenLabs rejected ELEVENLABS_API_KEY (401).", "Check the key in .env.");
    if (!res.ok) {
      const body = (await res.text()).slice(0, 300);
      throw new UserError(`ElevenLabs TTS failed (HTTP ${res.status}): ${body}`, res.status === 402 || /quota/i.test(body) ? "You may be out of credits; remove ttsProvider to use Kokoro." : undefined);
    }
    const mp3 = path.join(path.dirname(outFile), `${path.basename(outFile)}.mp3`);
    await writeFileAtomic(mp3, Buffer.from(await res.arrayBuffer()));
    await runOk("ffmpeg", ["-y", "-v", "error", "-i", mp3, outFile]);
    await rm(mp3, { force: true });
  },
};
