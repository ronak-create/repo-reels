import path from "node:path";
import { rm, writeFile } from "node:fs/promises";
import { exists } from "../lib/cache.js";
import { run, runOk } from "../lib/exec.js";
import { log, UserError } from "../lib/log.js";
import { ensureDir, paths, ROOT } from "../lib/paths.js";
import { voiceDefaults } from "../config/brand.js";
import { splitSentences } from "./kokoro.js";
import type { TTSProvider } from "./provider.js";

/**
 * Supertonic 3 on this machine (free, no key). Its OpenRAIL licence asks for a "machine-generated"
 * notice, which src/publish/text.ts adds to every post. The voices' recipes are in scripts/supertonic.py.
 */
const PACKAGES = ["supertonic==1.3.1", "praat-parselmouth==0.4.7", "soundfile==0.14.0", "numpy==2.5.5", "onnxruntime==1.32.0"];
const VENV = path.join(paths.cache, "supertonic-venv");
const PYTHON = process.platform === "win32" ? path.join(VENV, "Scripts", "python.exe") : path.join(VENV, "bin", "python");
/** Written once the packages are in, so a half-finished install is redone. */
const READY = path.join(VENV, "ready.txt");

/** Voice ids: F1-F5, M1-M5. */
export const isSupertonicVoice = (voice: string | undefined): boolean => /^[FM][1-5]$/.test(voice ?? "");

/**
 * A studio-mic sound: less rumble and harshness, softer "s" sounds, even volume.
 * The voice ends up 6 dB under its normal level so the music is heard at its own.
 */
const MIC_FILTER = [
  "highpass=f=75",
  "acompressor=threshold=-22dB:ratio=2.5:attack=12:release=180:makeup=2",
  "equalizer=f=200:t=q:w=1:g=1.75",
  "equalizer=f=3400:t=q:w=1:g=-4",
  "equalizer=f=6500:t=q:w=1:g=-3.2",
  "deesser=i=0.55:m=0.55:f=0.5",
  "highshelf=f=7500:g=-5",
  "loudnorm=I=-17:TP=-1.5",
  "aresample=48000",
  // -6 dB as picked; the renderer takes another 3 dB off when it turns mono into stereo, so half of it is done here.
  "volume=-3dB",
].join(",");

async function install(): Promise<void> {
  if (await exists(READY)) return;
  log.info("Setting up the Supertonic voice (first time only)");
  const uv = await run("uv", ["--version"]).catch(() => undefined);
  if (!uv || uv.code !== 0) throw new UserError("The Supertonic voice needs uv, which isn't on PATH.", "Install it: https://docs.astral.sh/uv/");
  await ensureDir(paths.cache);
  await runOk("uv", ["venv", "--clear", "--python", "3.12", VENV]);
  await runOk("uv", ["pip", "install", "--python", PYTHON, ...PACKAGES]);
  await writeFile(READY, PACKAGES.join("\n"));
}

export const supertonicProvider: TTSProvider = {
  id: "supertonic",
  defaultVoice: voiceDefaults.female,
  defaultSpeed: 1,
  revision: "2",
  ensureReady: install,
  async synthesize({ text, voice, speed, outFile }) {
    if (!isSupertonicVoice(voice)) throw new UserError(`Unknown Supertonic voice "${voice}".`, "Use F1-F5 or M1-M5.");
    const request = `${outFile}.json`;
    await writeFile(request, JSON.stringify({ sentences: splitSentences(text), voice, speed, out: outFile }));
    try {
      await runOk(PYTHON, ["-X", "utf8", path.join(ROOT, "scripts", "supertonic.py"), request]);
    } finally {
      await rm(request, { force: true });
    }
  },
  async finish(input, output) {
    await runOk("ffmpeg", ["-y", "-v", "error", "-i", input, "-af", MIC_FILTER, "-ar", "48000", "-ac", "1", output]);
  },
};
