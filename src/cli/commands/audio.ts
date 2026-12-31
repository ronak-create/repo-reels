import path from "node:path";
import pc from "picocolors";
import { captionsForReel } from "../../captions/index.js";
import { transcribeWords } from "../../captions/whisper.js";
import { mishears } from "../../captions/align.js";
import { log, UserError } from "../../lib/log.js";
import { paths } from "../../lib/paths.js";
import { assertFfmpeg } from "../../media/ffmpeg.js";
import { readSpec } from "../../spec/io.js";
import { checkReady } from "../../spec/schema.js";
import { synthesizeVoiceover, voiceoverForReel } from "../../tts/voiceover.js";

/** Validate the spec, then generate vo.wav + captions.json. Shared by `reel audio` and `reel render`. */
export async function prepareAudio(slug: string) {
  await assertFfmpeg();
  const spec = await readSpec(slug);
  const { errors, warnings } = checkReady(spec);
  for (const w of warnings) log.warn(w);
  if (errors.length) throw new UserError(`reels/${slug}/spec.json isn't ready to render:\n${errors.map((e) => `  • ${e}`).join("\n")}`);

  log.step("Generating voice-over");
  const vo = await voiceoverForReel(spec);
  if (vo.durationSec < 20 || vo.durationSec > 40) log.warn(`Voice-over is ${vo.durationSec.toFixed(1)}s; aim for 25-35s.`);

  log.step("Transcribing for word-level captions (whisper.cpp)");
  const captions = await captionsForReel(spec, vo.file, vo.durationSec);
  if (captions.mishears.length) {
    log.warn(`Whisper heard these differently; the voice may be mispronouncing them (consider "pronunciations"):`);
    for (const m of captions.mishears) log.info(`  "${m.word}" → heard "${m.heardAs}"`);
  }
  return { spec, vo, captions };
}

export async function audioCommand(slug: string): Promise<void> {
  const { captions } = await prepareAudio(slug);
  console.log(`\n ${pc.bold("Captions")}`);
  console.log(
    "   " +
      captions.words
        .map((w) => `${w.measured ? "" : pc.yellow("~")}${w.text}${pc.dim(`@${(w.startMs / 1000).toFixed(2)}`)}`)
        .join(" "),
  );
}

export const SAMPLE_VOICES = ["af_heart", "af_bella", "am_michael", "am_fenrir", "bm_george"];

/** Render the reel's script in several voices into reels/<slug>/voice-samples/ to pick one by ear. */
export async function voicesCommand(slug: string, opts: { voices?: string; speed?: number }): Promise<void> {
  await assertFfmpeg();
  const spec = await readSpec(slug);
  if (!spec.voiceoverScript.trim()) throw new UserError(`reels/${slug}/spec.json has no voiceoverScript yet.`);
  const voices = opts.voices ? opts.voices.split(",").map((v) => v.trim()).filter(Boolean) : SAMPLE_VOICES;
  const dir = path.join(paths.reel(slug), "voice-samples");

  log.step(`Generating ${voices.length} Kokoro voice samples`);
  const rows: string[] = [];
  for (const voice of voices) {
    const t = Date.now();
    const res = await synthesizeVoiceover({ script: spec.voiceoverScript, pronunciations: spec.pronunciations, provider: "kokoro", voice, speed: opts.speed ?? spec.voiceSpeed, outFile: path.join(dir, `${voice}${opts.speed ? `@${opts.speed}` : ""}.wav`) });
    const heard = await transcribeWords(res.file);
    const miss = mishears(spec.voiceoverScript, spec.pronunciations, heard);
    (res.cached ? log.cached : log.ok)(`${voice}: ${res.durationSec.toFixed(1)}s (${((Date.now() - t) / 1000).toFixed(1)}s)`);
    rows.push(`   ${pc.bold(voice.padEnd(11))} ${res.durationSec.toFixed(1).padStart(5)}s   ${miss.length ? pc.yellow(miss.map((m) => `"${m.word}"→"${m.heardAs}"`).join(", ")) : pc.green("whisper heard every word")}`);
  }
  console.log(`\n ${pc.bold("Voice samples")} ${pc.dim(dir)}`);
  for (const r of rows) console.log(r);
  console.log(`\n Pick one and set ${pc.bold(`"voice": "<id>"`)} in spec.json (or tell me to make it the default).`);
}
