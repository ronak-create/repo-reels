import path from "node:path";
import { readFile, rm, stat } from "node:fs/promises";
import { hash, readJson, writeJson } from "../lib/cache.js";
import { runOk } from "../lib/exec.js";
import { ensureDir, paths } from "../lib/paths.js";
import { assertFfmpeg } from "./ffmpeg.js";

/** A region of the source video, in source pixels. */
export interface CropBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** How far a pixel's luma must be from the background to count as content (0-255). */
const CONTENT_DELTA = 24;
/** Share of all content pixels that may be trimmed off each side (outliers and thin chrome). */
const TRIM = 0.01;
/** Breathing room kept around the content, as a share of the content box. */
const PAD = 0.04;
/** Only crop when it removes at least this share of the frame; small trims aren't worth the zoom. */
const MIN_SAVING = 0.2;
const SAMPLES = 12;
/** Frames are analysed at 1/DOWNSCALE size: plenty for finding margins, and fast. */
const DOWNSCALE = 4;

/**
 * Content box over a set of grayscale frames (same size, row-major luma bytes), in frame pixels.
 * The background is the median luma of the frame borders (terminal recordings sit on a flat dark
 * or light colour); content is every pixel that differs from it, summed over all frames. Returns null when
 * the content already fills most of the frame.
 */
export function contentBoxFromFrames(frames: Uint8Array[], width: number, height: number): CropBox | null {
  if (!frames.length || width < 8 || height < 8) return null;
  const border: number[] = [];
  for (const f of frames) {
    for (let x = 0; x < width; x++) border.push(f[x]!, f[(height - 1) * width + x]!);
    for (let y = 0; y < height; y++) border.push(f[y * width]!, f[y * width + width - 1]!);
  }
  border.sort((a, b) => a - b);
  const bg = border[Math.floor(border.length / 2)]!;

  const cols = new Uint32Array(width);
  const rows = new Uint32Array(height);
  for (const f of frames) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (Math.abs(f[y * width + x]! - bg) > CONTENT_DELTA) {
          cols[x]!++;
          rows[y]!++;
        }
      }
    }
  }
  // Trim the outermost sliver of content from each side: stray specks (compression noise, a cursor
  // blink) and thin chrome that runs past the text (a status bar's right end) shouldn't set the box.
  const total = cols.reduce((sum, v) => sum + v, 0);
  if (total === 0) return null;
  const span = (a: Uint32Array): [number, number] => {
    let lo = 0;
    for (let acc = 0; lo < a.length - 1 && acc + a[lo]! <= TRIM * total; lo++) acc += a[lo]!;
    let hi = a.length - 1;
    for (let acc = 0; hi > lo && acc + a[hi]! <= TRIM * total; hi--) acc += a[hi]!;
    return [lo, hi];
  };
  const [x0, x1] = span(cols);
  const [y0, y1] = span(rows);

  const padX = Math.round((x1 - x0 + 1) * PAD);
  const padY = Math.round((y1 - y0 + 1) * PAD);
  const box = {
    x: Math.max(0, x0 - padX),
    y: Math.max(0, y0 - padY),
    w: Math.min(width, x1 + 1 + padX) - Math.max(0, x0 - padX),
    h: Math.min(height, y1 + 1 + padY) - Math.max(0, y0 - padY),
  };
  if (box.w * box.h > (1 - MIN_SAVING) * width * height) return null;
  return box;
}

/**
 * Content box of a video (source pixels), or null if it already fills the frame. Samples a dozen
 * frames across the clip so content that appears later (a menu, a long line) is included.
 * Cached by file path, size and mtime.
 */
export async function detectContentBox(file: string, info: { width: number; height: number; duration: number }): Promise<CropBox | null> {
  const st = await stat(file);
  const cacheFile = path.join(paths.cache, "crop", `${hash(path.resolve(file), st.size, st.mtimeMs, CONTENT_DELTA, TRIM, PAD, MIN_SAVING)}.json`);
  const cached = await readJson<{ box: CropBox | null }>(cacheFile);
  if (cached) return cached.box;

  await assertFfmpeg();
  const sw = Math.max(8, Math.round(info.width / DOWNSCALE / 2) * 2);
  const sh = Math.max(8, Math.round(info.height / DOWNSCALE / 2) * 2);
  const raw = path.join(await ensureDir(path.join(paths.cache, "crop")), `${path.basename(cacheFile, ".json")}.gray`);
  const fps = SAMPLES / Math.max(0.5, info.duration);
  await runOk("ffmpeg", ["-y", "-v", "error", "-i", file, "-vf", `fps=${fps.toFixed(4)},scale=${sw}:${sh}:flags=area,format=gray`, "-f", "rawvideo", raw]);
  const buf = await readFile(raw);
  await rm(raw, { force: true });
  const size = sw * sh;
  const frames: Uint8Array[] = [];
  for (let off = 0; off + size <= buf.length; off += size) frames.push(buf.subarray(off, off + size));

  const small = contentBoxFromFrames(frames, sw, sh);
  const sx = info.width / sw;
  const sy = info.height / sh;
  const box = small
    ? (() => {
        const x = Math.max(0, Math.floor(small.x * sx));
        const y = Math.max(0, Math.floor(small.y * sy));
        return { x, y, w: Math.min(info.width - x, Math.ceil(small.w * sx)), h: Math.min(info.height - y, Math.ceil(small.h * sy)) };
      })()
    : null;
  await writeJson(cacheFile, { box });
  return box;
}
