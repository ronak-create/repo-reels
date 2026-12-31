import { run, runOk } from "../lib/exec.js";
import { UserError } from "../lib/log.js";

export const FFMPEG_INSTALL_HINT = [
  "Install FFmpeg on Windows (any one of):",
  "  winget install Gyan.FFmpeg",
  "  choco install ffmpeg",
  "  scoop install ffmpeg",
  "Then open a NEW terminal so PATH updates, and check with: ffmpeg -version",
].join("\n");

export async function binaryVersion(bin: string): Promise<string | undefined> {
  try {
    const res = await run(bin, ["-version"]);
    if (res.code !== 0) return undefined;
    const first = res.stdout.split("\n")[0]?.trim() ?? "";
    return first.match(/version (\S+)/)?.[1] ?? first;
  } catch {
    return undefined;
  }
}

let checked = false;
/** Throw a helpful error if ffmpeg/ffprobe are missing. Cached per process. */
export async function assertFfmpeg(): Promise<void> {
  if (checked) return;
  for (const bin of ["ffmpeg", "ffprobe"]) {
    if (!(await binaryVersion(bin))) {
      throw new UserError(`${bin} was not found on PATH.`, FFMPEG_INSTALL_HINT);
    }
  }
  checked = true;
}

export interface ProbeResult {
  kind: "video" | "image" | "audio" | "unknown";
  width: number;
  height: number;
  /** Seconds; 0 for still images. */
  duration: number;
  frames: number;
  codec: string;
  pixFmt: string;
}

interface FfprobeJson {
  streams?: Array<{
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    duration?: string;
    nb_frames?: string;
    nb_read_frames?: string;
    pix_fmt?: string;
  }>;
  format?: { duration?: string; format_name?: string };
}

const STILL_CODECS = new Set(["png", "mjpeg", "jpeg", "webp", "bmp", "tiff", "svg", "avif"]);

export async function probe(file: string, opts: { countFrames?: boolean } = {}): Promise<ProbeResult> {
  await assertFfmpeg();
  const args = ["-v", "error", "-show_streams", "-show_format", "-of", "json"];
  if (opts.countFrames) args.push("-count_frames");
  const res = await runOk("ffprobe", [...args, file]);
  const data = JSON.parse(res.stdout) as FfprobeJson;
  const v = data.streams?.find((s) => s.codec_type === "video");
  const a = data.streams?.find((s) => s.codec_type === "audio");
  const duration = Number(v?.duration ?? data.format?.duration ?? 0) || 0;
  if (v) {
    const codec = v.codec_name ?? "unknown";
    const frames = Number(v.nb_read_frames ?? v.nb_frames ?? 0) || 0;
    // A GIF/APNG/WebP with a single frame is a still image.
    const isStill = STILL_CODECS.has(codec) ? frames <= 1 : (codec === "gif" || codec === "apng") && frames <= 1;
    return {
      kind: isStill ? "image" : "video",
      width: v.width ?? 0,
      height: v.height ?? 0,
      duration: isStill ? 0 : duration,
      frames,
      codec,
      pixFmt: v.pix_fmt ?? "",
    };
  }
  if (a) return { kind: "audio", width: 0, height: 0, duration, frames: 0, codec: a.codec_name ?? "unknown", pixFmt: "" };
  return { kind: "unknown", width: 0, height: 0, duration: 0, frames: 0, codec: "unknown", pixFmt: "" };
}

/**
 * Convert any video/GIF to a Remotion-friendly H.264 mp4: yuv420p, even dimensions,
 * max 1080px wide, constant 30fps, optional trim, no audio.
 */
export async function toMp4(input: string, output: string, opts: { maxSeconds?: number; startSeconds?: number } = {}): Promise<void> {
  await assertFfmpeg();
  const args = ["-y", "-v", "error"];
  if (opts.startSeconds) args.push("-ss", String(opts.startSeconds));
  args.push("-i", input);
  if (opts.maxSeconds) args.push("-t", String(opts.maxSeconds));
  args.push(
    "-vf",
    "scale='min(1080,iw)':-2:flags=lanczos,fps=30,format=yuv420p,pad=ceil(iw/2)*2:ceil(ih/2)*2",
    "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-movflags", "+faststart", "-an",
    output,
  );
  await runOk("ffmpeg", args);
}

/** Normalise any image to PNG (handles webp/avif/jpg; first frame only). */
export async function toPng(input: string, output: string): Promise<void> {
  await assertFfmpeg();
  await runOk("ffmpeg", ["-y", "-v", "error", "-i", input, "-frames:v", "1", output]);
}

/**
 * Mean alpha (0 = fully transparent, 255 = opaque) of an image's first frame, or 255 if it has no alpha.
 * Logos/wordmarks are mostly transparent; screenshots are opaque.
 */
export async function meanAlpha(file: string): Promise<number> {
  await assertFfmpeg();
  const res = await run("ffmpeg", ["-v", "info", "-i", file, "-frames:v", "1", "-vf", "format=rgba,alphaextract,signalstats,metadata=print:key=lavfi.signalstats.YAVG", "-f", "null", "-"]);
  const m = res.stderr.match(/lavfi\.signalstats\.YAVG=([\d.]+)/);
  return m ? Number(m[1]) : 255;
}

/** EBU R128 loudness normalisation for voice-over, 48kHz mono WAV. */
export async function loudnorm(input: string, output: string): Promise<void> {
  await assertFfmpeg();
  await runOk("ffmpeg", ["-y", "-v", "error", "-i", input, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "48000", "-ac", "1", output]);
}

/** 16kHz mono PCM WAV, the format whisper.cpp requires. */
export async function toWhisperWav(input: string, output: string): Promise<void> {
  await assertFfmpeg();
  await runOk("ffmpeg", ["-y", "-v", "error", "-i", input, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", output]);
}

/**
 * Earliest start time (s) in [0, maxStart] where the video shows real content. GIF demos often open
 * on an empty terminal; luma entropy (visual detail) jumps once the UI draws.
 */
export async function richestStart(file: string, maxStart: number): Promise<number> {
  if (maxStart <= 0.25) return 0;
  await assertFfmpeg();
  const res = await run("ffmpeg", ["-v", "info", "-i", file, "-t", String(maxStart + 0.01), "-vf", "fps=4,entropy,metadata=print:key=lavfi.entropy.entropy.normal.Y", "-f", "null", "-"]);
  const values = [...res.stderr.matchAll(/entropy\.normal\.Y=([\d.]+)/g)].map((m) => Number(m[1]));
  if (values.length < 2) return 0;
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max - min < 0.05) return 0; // uniform detail: the first frame is already fine
  const idx = values.findIndex((v) => v >= min + 0.85 * (max - min));
  return Math.max(0, idx) / 4;
}

/** Make a near-black background transparent (for logos exported on an opaque dark square). */
export async function keyOutBackground(input: string, output: string, hexColor: string): Promise<void> {
  await assertFfmpeg();
  await runOk("ffmpeg", ["-y", "-v", "error", "-i", input, "-vf", `format=rgba,colorkey=0x${hexColor}:0.07:0.04`, "-frames:v", "1", output]);
}
