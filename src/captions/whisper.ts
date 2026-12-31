import path from "node:path";
import { rm } from "node:fs/promises";
import { downloadWhisperModel, installWhisperCpp, toCaptions, transcribe } from "@remotion/install-whisper-cpp";
import { exists } from "../lib/cache.js";
import { log } from "../lib/log.js";
import { ensureDir, paths } from "../lib/paths.js";
import { toWhisperWav } from "../media/ffmpeg.js";

/** 1.5.5 is the version Remotion ships a prebuilt Windows binary for; it supports DTW token timestamps. */
const WHISPER_VERSION = "1.5.5";
/** small.en: good timing accuracy on CPU (~10s per 30s of audio). Exact words come from the script anyway. */
const WHISPER_MODEL = "small.en" as const;

export interface TimedWord {
  text: string;
  startMs: number;
  endMs: number;
}

let ready: Promise<string> | null = null;

/** Install whisper.cpp + model into .cache/whisper on first use. */
export function ensureWhisper(): Promise<string> {
  if (!ready) {
    ready = (async () => {
      const dir = path.join(paths.whisper, WHISPER_VERSION);
      if (!(await exists(dir))) {
        log.info(`Installing whisper.cpp ${WHISPER_VERSION} (one-time)…`);
        await ensureDir(paths.whisper);
        await installWhisperCpp({ version: WHISPER_VERSION, to: dir, printOutput: false });
      }
      if (!(await exists(path.join(paths.whisper, `ggml-${WHISPER_MODEL}.bin`)))) {
        log.info(`Downloading whisper model ${WHISPER_MODEL} (~470 MB, one-time)…`);
        await downloadWhisperModel({ model: WHISPER_MODEL, folder: paths.whisper, printOutput: false });
      }
      return dir;
    })();
  }
  return ready;
}

/** Transcribe a WAV and return word-level timings (sub-word tokens merged into words). */
export async function transcribeWords(audioFile: string): Promise<TimedWord[]> {
  const whisperDir = await ensureWhisper();
  const wav16 = path.join(path.dirname(audioFile), `.${path.basename(audioFile, path.extname(audioFile))}.16k.wav`);
  await toWhisperWav(audioFile, wav16);
  try {
    const out = await transcribe({
      inputPath: wav16,
      whisperPath: whisperDir,
      whisperCppVersion: WHISPER_VERSION,
      model: WHISPER_MODEL,
      modelFolder: paths.whisper,
      tokenLevelTimestamps: true,
      language: "en",
      printOutput: false,
    });
    const { captions } = toCaptions({ whisperCppOutput: out });
    return mergeTokens(captions.map((c) => ({ text: c.text, startMs: c.startMs, endMs: c.endMs })));
  } finally {
    await rm(wav16, { force: true });
  }
}

/** Whisper tokens with a leading space start a new word; others ("azy", "'s", ".") continue the previous one. */
export function mergeTokens(tokens: TimedWord[]): TimedWord[] {
  const words: TimedWord[] = [];
  for (const t of tokens) {
    if (!t.text.trim() || /^\[.*\]$/.test(t.text.trim())) continue; // skip blanks and [_BEG_]-style markers
    const prev = words.at(-1);
    if (prev && !/^\s/.test(t.text)) {
      prev.text += t.text;
      prev.endMs = Math.max(prev.endMs, t.endMs);
    } else {
      words.push({ text: t.text.trim(), startMs: t.startMs, endMs: t.endMs });
    }
  }
  return words;
}
