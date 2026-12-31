import pc from "picocolors";
import { log } from "../../lib/log.js";
import { buildReelProps } from "../../render/props.js";
import { renderReel, type RenderResult } from "../../render/render.js";
import { syncWarnings } from "../../render/sync.js";
import { prepareAudio } from "./audio.js";

export async function renderCommand(slug: string, opts: { stills?: boolean; safeArea?: boolean }): Promise<RenderResult> {
  const { spec, vo, captions } = await prepareAudio(slug);

  log.step("Building reel props");
  const { props, publicDir, music } = await buildReelProps(spec, captions, vo.durationSec, { debugSafeArea: opts.safeArea });
  const s = props.timing.scenes;
  const sec = (f: number) => (f / props.timing.fps).toFixed(1);
  log.ok(`${sec(props.timing.totalFrames)}s · hook ${sec(s.hook.duration)}s · demo ${sec(s.demo.duration)}s · what ${sec(s.what.duration)}s · builder ${sec(s.builder.duration)}s · end ${sec(s.end.duration)}s`);
  for (const d of props.demo) log.info(`beat "${d.beat}" → ${d.mediaId ?? "(tier visual)"}${d.trimBeforeSec ? ` from ${d.trimBeforeSec}s` : ""}`);
  log.info(music ? `music: ${music} (ducked under the voice)` : "music: none (music/ is empty)");
  for (const w of syncWarnings(props)) log.warn(w);

  log.step(opts.stills ? "Rendering stills" : "Rendering with Remotion");
  const result = await renderReel(slug, props, publicDir, { stillsOnly: opts.stills });
  if (!opts.stills) {
    console.log(`\n ${pc.green("✔")} ${pc.bold(`reels/${slug}/out.mp4`)} ${pc.dim(`${result.durationSec.toFixed(1)}s · ${(result.sizeBytes / 1048576).toFixed(1)} MB · 1080x1920 30fps`)}`);
  }
  return result;
}
