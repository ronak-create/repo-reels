import path from "node:path";
import { copyFile, rm } from "node:fs/promises";
import { exists, hash } from "../lib/cache.js";
import { log } from "../lib/log.js";
import { ensureDir, paths } from "../lib/paths.js";
import { loudnorm, probe } from "../media/ffmpeg.js";
import { getProvider } from "./registry.js";

/** Apply spoken substitutions (whole words, case-insensitive): captions keep the original text. */
export function applyPronunciations(text: string, pronunciations: Record<string, string> | undefined): string {
  let out = text;
  for (const [word, spoken] of Object.entries(pronunciations ?? {})) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(?<![\\w])${escaped}(?![\\w])`, "gi"), spoken);
  }
  return out;
}

export interface VoiceoverResult {
  /** Loudness-normalised 48kHz mono WAV. */
  file: string;
  durationSec: number;
  provider: string;
  voice: string;
  cached: boolean;
}

/**
 * Synthesize `script` to `outFile`. Results are cached in .cache/tts by (provider, voice, spoken text),
 * so re-renders with an unchanged script skip TTS entirely.
 */
export async function synthesizeVoiceover(opts: {
  script: string;
  pronunciations?: Record<string, string> | undefined;
  provider?: string | undefined;
  voice?: string | undefined;
  speed?: number | undefined;
  outFile: string;
}): Promise<VoiceoverResult> {
  const provider = getProvider(opts.provider, opts.voice);
  const voice = opts.voice ?? provider.defaultVoice;
  const speed = opts.speed ?? provider.defaultSpeed;
  const spoken = applyPronunciations(opts.script, opts.pronunciations);
  const key = hash("vo-v1", provider.revision ? `${provider.id}@${provider.revision}` : provider.id, voice, speed, spoken);
  const cached = path.join(await ensureDir(paths.tts), `${key}.wav`);

  let wasCached = true;
  if (!(await exists(cached))) {
    wasCached = false;
    await provider.ensureReady();
    const raw = path.join(paths.tts, `${key}.raw.wav`);
    await provider.synthesize({ text: spoken, voice, speed, outFile: raw });
    await (provider.finish ?? loudnorm)(raw, cached);
    await rm(raw, { force: true });
  }
  await ensureDir(path.dirname(opts.outFile));
  await copyFile(cached, opts.outFile);
  const info = await probe(opts.outFile);
  return { file: opts.outFile, durationSec: info.duration, provider: provider.id, voice, cached: wasCached };
}

export async function voiceoverForReel(spec: {
  slug: string;
  voiceoverScript: string;
  pronunciations?: Record<string, string> | undefined;
  ttsProvider?: string | undefined;
  voice?: string | undefined;
  voiceSpeed?: number | undefined;
}): Promise<VoiceoverResult> {
  const outFile = path.join(paths.reel(spec.slug), "audio", "vo.wav");
  const res = await synthesizeVoiceover({ script: spec.voiceoverScript, pronunciations: spec.pronunciations, provider: spec.ttsProvider, voice: spec.voice, speed: spec.voiceSpeed, outFile });
  (res.cached ? log.cached : log.ok)(`voice-over: ${res.provider}/${res.voice}, ${res.durationSec.toFixed(1)}s → reels/${spec.slug}/audio/vo.wav`);
  return res;
}
