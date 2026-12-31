import path from "node:path";
import { readFile } from "node:fs/promises";
import { hash, readJson, writeJson } from "../lib/cache.js";
import { log } from "../lib/log.js";
import { paths } from "../lib/paths.js";
import { alignToScript, mishears, type CaptionWord } from "./align.js";
import { transcribeWords, type TimedWord } from "./whisper.js";

export interface CaptionsFile {
  key: string;
  durationMs: number;
  words: CaptionWord[];
  /** Raw whisper output, kept for debugging timing issues. */
  heard: TimedWord[];
  mishears: Array<{ word: string; heardAs: string }>;
}

/**
 * Word-level captions for a voice-over: whisper.cpp timings snapped onto the exact script words.
 * Cached in reels/<slug>/captions.json, keyed by the audio content + script.
 */
export async function captionsForReel(spec: { slug: string; voiceoverScript: string; pronunciations?: Record<string, string> | undefined }, voFile: string, durationSec: number): Promise<CaptionsFile> {
  const out = path.join(paths.reel(spec.slug), "captions.json");
  const key = hash("captions-v2", await readFile(voFile), spec.voiceoverScript, JSON.stringify(spec.pronunciations ?? {}));
  const existing = await readJson<CaptionsFile>(out);
  if (existing?.key === key) {
    log.cached(`captions: ${existing.words.length} words → reels/${spec.slug}/captions.json`);
    return existing;
  }
  const t = Date.now();
  const heard = await transcribeWords(voFile);
  const durationMs = Math.round(durationSec * 1000);
  const words = alignToScript(spec.voiceoverScript, spec.pronunciations, heard, durationMs);
  const file: CaptionsFile = { key, durationMs, words, heard, mishears: mishears(spec.voiceoverScript, spec.pronunciations, heard) };
  await writeJson(out, file);
  const measured = words.filter((w) => w.measured).length;
  log.ok(`captions: ${words.length} words (${measured} timed by whisper, ${words.length - measured} interpolated) in ${((Date.now() - t) / 1000).toFixed(1)}s → reels/${spec.slug}/captions.json`);
  return file;
}
