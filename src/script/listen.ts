import path from "node:path";
import { mishears } from "../captions/align.js";
import { captionsForReel } from "../captions/index.js";
import { transcribeWords } from "../captions/whisper.js";
import { paths } from "../lib/paths.js";
import type { Spec } from "../spec/schema.js";
import { getProvider } from "../tts/registry.js";
import { synthesizeVoiceover } from "../tts/voiceover.js";
import { joinScript, mergedPronunciations, pronunciationProbe, wordsSaidWrong, type DraftScript, type ListenResult } from "./validate.js";

/**
 * A listener for `writeScript`: speaks a draft with the reel's voice and runs whisper on it, the
 * same way `render` does. Both steps are cached by content, so `render` reuses the final draft's
 * audio and captions for free. Returns undefined for paid TTS (ElevenLabs), where every attempt
 * would cost money.
 */
export function reelListener(spec: Spec): ((d: DraftScript) => Promise<ListenResult>) | undefined {
  if (getProvider(spec.ttsProvider, spec.voice).id === "elevenlabs") return undefined;
  return async (d) => {
    const voiceoverScript = joinScript(d);
    const pronunciations = mergedPronunciations(d, spec.pronunciations);
    const vo = await synthesizeVoiceover({
      script: voiceoverScript,
      pronunciations,
      provider: spec.ttsProvider,
      voice: spec.voice,
      speed: spec.voiceSpeed,
      outFile: path.join(paths.reel(spec.slug), "audio", "vo.wav"),
    });
    const captions = await captionsForReel({ slug: spec.slug, voiceoverScript, pronunciations }, vo.file, vo.durationSec);
    return { durationSec: vo.durationSec, mishears: captions.mishears };
  };
}

/**
 * Models over-suggest pronunciations, some harmful ("JSON" → "J S O N"). This speaks the suggested
 * words *without* any entries and keeps an entry only when the voice gets that word wrong on its
 * own (Kokoro: "lazygit" → "laserjet", "stdin" → "asteedin"). Multi-word keys can't be judged this
 * way and are kept. Undefined for paid TTS, like `reelListener`.
 */
export function pronunciationVetter(spec: Spec): ((p: Record<string, string>) => Promise<{ kept: Record<string, string>; dropped: string[] }>) | undefined {
  if (getProvider(spec.ttsProvider, spec.voice).id === "elevenlabs") return undefined;
  // Attempts often suggest the same words again; judge each set once.
  const judged = new Map<string, Set<string>>();
  return async (p) => {
    const words = Object.keys(p).filter((w) => !/\s/.test(w));
    if (!words.length) return { kept: p, dropped: [] };
    const probe = pronunciationProbe(words);
    let wrong = judged.get(probe);
    if (!wrong) {
      const vo = await synthesizeVoiceover({
        script: probe,
        provider: spec.ttsProvider,
        voice: spec.voice,
        speed: spec.voiceSpeed,
        outFile: path.join(paths.reel(spec.slug), "audio", "pronunciation-probe.wav"),
      });
      wrong = wordsSaidWrong(words, mishears(probe, undefined, await transcribeWords(vo.file)));
      judged.set(probe, wrong);
    }
    const dropped = words.filter((w) => !wrong.has(w));
    return { kept: Object.fromEntries(Object.entries(p).filter(([w]) => !dropped.includes(w))), dropped };
  };
}
