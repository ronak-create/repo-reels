import path from "node:path";
import os from "node:os";
import { readdir, rename, rm, stat } from "node:fs/promises";
import { bundle } from "@remotion/bundler";
import { ensureBrowser, renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import { log } from "../lib/log.js";
import { ensureDir, paths, ROOT } from "../lib/paths.js";
import type { ReelProps, SceneId } from "./types.js";

const ENTRY = path.join(ROOT, "src", "render", "index.ts");
const COMPOSITION_ID = "Reel";

/** What `render` hands to whatever comes next (v1: publishing). */
export interface RenderResult {
  slug: string;
  output: string;
  durationSec: number;
  sizeBytes: number;
  stills: string[];
}

function progressLine(label: string): (p: number) => void {
  let last = -1;
  return (p) => {
    const pct = Math.floor(p * 100);
    if (pct === last) return;
    last = pct;
    if (process.stdout.isTTY) process.stdout.write(`\r    ${label} ${String(pct).padStart(3)}%`);
    else if (pct % 25 === 0) console.log(`    ${label} ${pct}%`);
    if (pct === 100 && process.stdout.isTTY) process.stdout.write("\n");
  };
}

async function prepare(slug: string, props: ReelProps, publicDir: string) {
  const t = Date.now();
  const serveUrl = await bundle({
    entryPoint: ENTRY,
    publicDir,
    outDir: path.join(paths.cache, "render", slug, "bundle"),
    onProgress: (() => {
      const line = progressLine("bundling");
      return (pct: number) => line(pct / 100); // bundler reports 0-100
    })(),
  });
  log.ok(`bundled template (${((Date.now() - t) / 1000).toFixed(1)}s)`);
  await ensureBrowser({ onBrowserDownload: () => {
    log.info("Downloading Chrome Headless Shell for rendering (one-time)…");
    return { version: null, onProgress: () => undefined };
  } });
  const composition = await selectComposition({ serveUrl, id: COMPOSITION_ID, inputProps: props });
  return { serveUrl, composition };
}

/** Representative frames: first frame + the middle of each scene (for quick review). */
export function stillFrames(props: ReelProps): Array<{ name: string; frame: number }> {
  const s = props.timing.scenes;
  const mid = (id: SceneId) => s[id].from + Math.floor(s[id].duration / 2);
  return [
    { name: "0-hook-frame0", frame: 0 },
    { name: "1-hook", frame: mid("hook") },
    { name: "2-demo", frame: mid("demo") },
    { name: "3-what", frame: s.what.from + Math.floor(s.what.duration * 0.8) },
    { name: "4-builder", frame: s.builder.from + Math.floor(s.builder.duration * 0.6) },
    { name: "5-end", frame: s.end.from + Math.floor(s.end.duration * 0.6) },
    // One still per joke visual, once it has settled, for checking the layout.
    ...(props.gags ?? []).map((g, i) => ({ name: `6-gag-${i + 1}-${g.type}`, frame: g.from + Math.min(Math.floor(g.duration * 0.6), 40) })),
  ];
}

export async function renderReel(slug: string, props: ReelProps, publicDir: string, opts: { stillsOnly?: boolean } = {}): Promise<RenderResult> {
  const { serveUrl, composition } = await prepare(slug, props, publicDir);
  const reelDir = paths.reel(slug);
  const stillsDir = await ensureDir(path.join(reelDir, "stills"));
  // Gag stills from an earlier script would sit next to this one's and look like they belong to it.
  for (const f of await readdir(stillsDir)) if (f.startsWith("6-gag-")) await rm(path.join(stillsDir, f), { force: true });

  const stills: string[] = [];
  for (const s of stillFrames(props)) {
    const output = path.join(stillsDir, `${s.name}.png`);
    await renderStill({ composition, serveUrl, inputProps: props, frame: Math.min(s.frame, composition.durationInFrames - 1), output });
    stills.push(output);
  }
  log.ok(`${stills.length} stills → reels/${slug}/stills/`);

  const output = path.join(reelDir, "out.mp4");
  if (!opts.stillsOnly) {
    const tmp = path.join(reelDir, "out.tmp.mp4");
    const t = Date.now();
    const onProgress = progressLine("rendering");
    await renderMedia({
      composition,
      serveUrl,
      inputProps: props,
      codec: "h264",
      crf: 18,
      pixelFormat: "yuv420p",
      // Limited-range BT.709 tagging: what Instagram/YouTube/X expect (default output is full-range yuvj420p).
      colorSpace: "bt709",
      audioCodec: "aac",
      audioBitrate: "192k",
      outputLocation: tmp,
      concurrency: Math.max(2, Math.floor(os.cpus().length / 2)),
      onProgress: ({ progress }) => onProgress(progress),
    });
    await rm(output, { force: true });
    await rename(tmp, output);
    log.ok(`rendered in ${((Date.now() - t) / 1000).toFixed(0)}s`);
  }
  const exists = await stat(output).catch(() => null);
  return {
    slug,
    output,
    durationSec: composition.durationInFrames / composition.fps,
    sizeBytes: exists?.size ?? 0,
    stills,
  };
}
