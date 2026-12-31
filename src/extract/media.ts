import path from "node:path";
import { copyFile, readdir, readFile, rm } from "node:fs/promises";
import { exists, hash, readJson, writeFileAtomic, writeJson } from "../lib/cache.js";
import { ensureDir, paths, toPosixRelative } from "../lib/paths.js";
import { meanAlpha, probe, toMp4, toPng, type ProbeResult } from "../media/ffmpeg.js";
import { urlFilterReason } from "./badges.js";
import type { MediaRef } from "./readme.js";

export type MediaRole = "hook" | "demo" | "screenshot" | "logo" | "extra";

export interface PreparedMedia {
  id: string;
  role: MediaRole;
  kind: "video" | "image";
  /** Path relative to the reel folder, forward slashes. */
  file: string;
  sourceUrl: string;
  width: number;
  height: number;
  /** Seconds (after trimming); 0 for images. */
  duration: number;
  /** Original duration before trimming. */
  sourceDuration: number;
  alt: string;
  section: string | null;
  readmeOrder: number;
}

export interface FilteredMedia {
  url: string;
  reason: string;
}

export interface MediaResult {
  kept: PreparedMedia[];
  filtered: FilteredMedia[];
  warnings: string[];
}

const MAX_DOWNLOAD_BYTES = 60 * 1024 * 1024;
const MIN_SIDE = 200;
/** Long enough that one long demo video can feed the hook and several demo beats. */
const MAX_VIDEO_SECONDS = 45;
const MAX_VIDEOS = 6;
const MAX_IMAGES = 8;
/** Mean alpha below this = mostly transparent = logo/wordmark, not a screenshot. */
const LOGO_ALPHA = 180;

const CT_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/apng": "png",
  "image/svg+xml": "svg",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

interface DownloadMeta {
  url: string;
  finalUrl: string;
  contentType: string;
  bytes: number;
  ext: string;
}

type DownloadOutcome = { ok: true; file: string; meta: DownloadMeta; cached: boolean } | { ok: false; reason: string };

/** Download a URL into the shared content cache (.cache/downloads), keyed by URL. */
export async function downloadCached(url: string): Promise<DownloadOutcome> {
  const key = hash(url);
  const metaFile = path.join(paths.downloads, `${key}.json`);
  const meta = await readJson<DownloadMeta>(metaFile);
  if (meta) {
    const file = path.join(paths.downloads, `${key}.${meta.ext}`);
    if (await exists(file)) return { ok: true, file, meta, cached: true };
  }

  let res: Response;
  try {
    res = await fetch(url, { redirect: "follow", headers: { "User-Agent": "repo-reels" }, signal: AbortSignal.timeout(60_000) });
  } catch (err) {
    return { ok: false, reason: `download failed (${(err as Error).message})` };
  }
  if (!res.ok) return { ok: false, reason: `download failed (HTTP ${res.status})` };

  const contentType = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_DOWNLOAD_BYTES) return { ok: false, reason: `too large (${Math.round(declared / 1e6)} MB)` };
  if (contentType.startsWith("text/html")) return { ok: false, reason: "URL is a web page, not a media file" };

  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_DOWNLOAD_BYTES) return { ok: false, reason: `too large (${Math.round(buf.length / 1e6)} MB)` };

  const urlExt = new URL(res.url || url).pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase();
  const ext = CT_EXT[contentType] ?? (urlExt && Object.values(CT_EXT).includes(urlExt) ? urlExt : "bin");
  if (ext === "svg") return { ok: false, reason: "SVG (badge/logo-like, not usable as video)" };

  const file = path.join(paths.downloads, `${key}.${ext}`);
  await writeFileAtomic(file, buf);
  const newMeta: DownloadMeta = { url, finalUrl: res.url || url, contentType, bytes: buf.length, ext };
  await writeJson(metaFile, newMeta);
  return { ok: true, file, meta: newMeta, cached: false };
}

/** Reasons that can be decided from README context alone, before downloading. */
/** Sections whose images are never the product (badges, people, partners). */
const NON_PRODUCT_SECTION = /\b(licen[cs]e|contribut(e|ing|ors?)|acknowledg(e)?ments?|credits|sponsors?|backers?|donat(e|ions?)|supporters?|thanks|star history|stargazers)\b/i;

export function preFilterReason(ref: MediaRef): string | null {
  const urlReason = urlFilterReason(ref.url);
  if (urlReason) return urlReason;
  if (ref.sponsorContext) return "sponsor/ad/contributors section";
  if (ref.section && NON_PRODUCT_SECTION.test(ref.section)) return `not product media ("${ref.section}" section)`;
  if (ref.declaredWidth !== null && ref.declaredWidth < 150) return `displayed tiny in README (width=${ref.declaredWidth})`;
  if (ref.linkedTo && !isSelfLink(ref.url, ref.linkedTo)) {
    const host = safeHost(ref.linkedTo);
    if (/youtube\.com|youtu\.be|vimeo\.com|loom\.com/.test(host)) return `thumbnail linking to a video on ${host}`;
    if (ref.inImageRow) return `linked image in a row (badge/social link to ${host})`;
  }
  return null;
}

function isSelfLink(mediaUrl: string, link: string): boolean {
  if (mediaUrl === link) return true;
  const a = mediaUrl.split("/").pop()?.split("?")[0];
  const b = link.split("/").pop()?.split("?")[0];
  return Boolean(a && a === b);
}

function safeHost(u: string): string {
  try {
    return new URL(u).hostname;
  } catch {
    return u;
  }
}

const LOGO_HINT = /\b(logo|icon|banner|wordmark|brand|header|title)\b|[-_](logo|icon|banner)[-_.]/i;

interface Probed {
  ref: MediaRef;
  file: string;
  ext: string;
  info: ProbeResult;
  cached: boolean;
}

/**
 * Download every README media reference, drop the unusable ones (with reasons), and convert the
 * keepers into Remotion-ready files inside reels/<slug>/assets.
 */
export async function collectMedia(refs: MediaRef[], reelDir: string, onProgress?: (msg: string) => void): Promise<MediaResult> {
  const filtered: FilteredMedia[] = [];
  const warnings: string[] = [];
  const candidates: MediaRef[] = [];

  for (const ref of refs) {
    const reason = preFilterReason(ref);
    if (reason) filtered.push({ url: ref.url, reason });
    else candidates.push(ref);
  }

  // Download + probe with limited concurrency.
  const probed: Probed[] = [];
  await mapLimit(candidates, 4, async (ref) => {
    const dl = await downloadCached(ref.url);
    if (!dl.ok) {
      filtered.push({ url: ref.url, reason: dl.reason });
      return;
    }
    onProgress?.(`${dl.cached ? "cached " : "downloaded "}${shortUrl(ref.url)} (${Math.round(dl.meta.bytes / 1024)} KB)`);
    try {
      const info = await probe(dl.file, { countFrames: dl.meta.ext === "gif" || dl.meta.ext === "png" || dl.meta.ext === "webp" });
      probed.push({ ref, file: dl.file, ext: dl.meta.ext, info, cached: dl.cached });
    } catch {
      filtered.push({ url: ref.url, reason: "unreadable media (ffprobe failed)" });
    }
  });
  probed.sort((a, b) => a.ref.order - b.ref.order);

  const videos: Probed[] = [];
  const banners: Probed[] = [];
  const images: Array<Probed & { logo: boolean }> = [];
  for (const p of probed) {
    const { info, ref } = p;
    if (info.kind !== "video" && info.kind !== "image") {
      filtered.push({ url: ref.url, reason: `not an image/video (${info.codec})` });
      continue;
    }
    if (Math.min(info.width, info.height) < MIN_SIDE) {
      filtered.push({ url: ref.url, reason: `too small (${info.width}x${info.height})` });
      continue;
    }
    if (info.kind === "video" && info.duration < 0.5) {
      filtered.push({ url: ref.url, reason: `video too short (${info.duration.toFixed(2)}s)` });
      continue;
    }
    if (info.kind === "video") {
      // A very wide animated GIF (e.g. glow's 1080x244 title banner) is branding, not a demo.
      if (info.width / Math.max(1, info.height) > 2.5) banners.push(p);
      else videos.push(p);
      continue;
    }
    const aspect = info.width / info.height;
    const hinted = LOGO_HINT.test(`${ref.alt} ${ref.url.split("/").pop() ?? ""}`);
    const alpha = /a|pal8/.test(info.pixFmt) ? await meanAlpha(p.file) : 255;
    // Header-area images (before any heading) that are banner-wide or near-square are almost always
    // the project logo/wordmark, even on an opaque background (lazygit's is).
    const headerLogo = ref.section === null && (aspect > 2.5 || (aspect > 0.8 && aspect < 1.25));
    const logo = hinted || alpha < LOGO_ALPHA || headerLogo;
    images.push({ ...p, logo });
  }

  for (const b of banners) filtered.push({ url: b.ref.url, reason: `animated banner (${b.info.width}x${b.info.height}, branding, not a demo)` });

  const kept: PreparedMedia[] = [];
  // Only create the reel folder when there is something to keep (tier E repos leave no trace).
  const assetsDir = path.join(reelDir, "assets");
  if (videos.length || images.length) await ensureDir(assetsDir);

  // Videos/GIFs: first in README order is the hook, the rest are demo material.
  for (const [i, p] of videos.entries()) {
    if (i >= MAX_VIDEOS) {
      filtered.push({ url: p.ref.url, reason: `not used (limit ${MAX_VIDEOS} videos)` });
      continue;
    }
    const id = `video-${String(i + 1).padStart(2, "0")}`;
    const out = path.join(assetsDir, `${id}.mp4`);
    await prepareOnce(out, `${p.ref.url}|${MAX_VIDEO_SECONDS}`, async () => {
      onProgress?.(`converting ${shortUrl(p.ref.url)} → assets/${id}.mp4`);
      await toMp4(p.file, out, { maxSeconds: MAX_VIDEO_SECONDS });
    });
    const outInfo = await probe(out);
    if (p.info.duration > MAX_VIDEO_SECONDS + 0.5) {
      warnings.push(`${id} was ${p.info.duration.toFixed(1)}s long; trimmed to ${MAX_VIDEO_SECONDS}s.`);
    }
    kept.push({
      id,
      role: i === 0 ? "hook" : "demo",
      kind: "video",
      file: toPosixRelative(reelDir, out),
      sourceUrl: p.ref.url,
      width: outInfo.width,
      height: outInfo.height,
      duration: Number(outInfo.duration.toFixed(2)),
      sourceDuration: Number(p.info.duration.toFixed(2)),
      alt: p.ref.alt,
      section: p.ref.section,
      readmeOrder: p.ref.order,
    });
  }

  let shots = 0;
  for (const p of images) {
    if (!p.logo && shots >= MAX_IMAGES) {
      filtered.push({ url: p.ref.url, reason: `not used (limit ${MAX_IMAGES} screenshots)` });
      continue;
    }
    const n = p.logo ? kept.filter((k) => k.role === "logo").length + 1 : ++shots;
    const id = `${p.logo ? "logo" : "image"}-${String(n).padStart(2, "0")}`;
    const ext = p.ext === "jpg" || p.ext === "png" ? p.ext : "png";
    const out = path.join(assetsDir, `${id}.${ext}`);
    await prepareOnce(out, p.ref.url, () => (ext === p.ext ? copyFile(p.file, out) : toPng(p.file, out)));
    kept.push({
      id,
      role: p.logo ? "logo" : "screenshot",
      kind: "image",
      file: toPosixRelative(reelDir, out),
      sourceUrl: p.ref.url,
      width: p.info.width,
      height: p.info.height,
      duration: 0,
      sourceDuration: 0,
      alt: p.ref.alt,
      section: p.ref.section,
      readmeOrder: p.ref.order,
    });
  }

  kept.sort((a, b) => a.readmeOrder - b.readmeOrder);
  await pruneAssets(assetsDir, new Set(kept.map((k) => path.basename(k.file))));
  return { kept, filtered, warnings };
}

/** Download the owner's avatar as assets/avatar.png (512px). */
export async function downloadAvatar(avatarUrl: string, reelDir: string): Promise<string | null> {
  const u = new URL(avatarUrl);
  u.searchParams.set("s", "512");
  const dl = await downloadCached(u.toString());
  if (!dl.ok) return null;
  const out = path.join(await ensureDir(path.join(reelDir, "assets")), "avatar.png");
  await prepareOnce(out, u.toString(), () => toPng(dl.file, out));
  return toPosixRelative(reelDir, out);
}

/**
 * Produce `out` via `make` unless it already exists and was made from the same source key
 * (recorded in a hidden .src stamp next to it). Makes re-runs instant and never serves stale files.
 */
async function prepareOnce(out: string, srcKey: string, make: () => Promise<void>): Promise<void> {
  const stamp = path.join(path.dirname(out), `.${path.basename(out)}.src`);
  if ((await exists(out)) && (await readFile(stamp, "utf8").catch(() => "")) === srcKey) return;
  await make();
  await writeFileAtomic(stamp, srcKey);
}

/** Remove media from a previous init that is no longer kept (ids can shift when a README changes). */
async function pruneAssets(assetsDir: string, keep: Set<string>): Promise<void> {
  const MANAGED = /^(video|image|logo)-\d+\.(mp4|png|jpg)$/;
  const files = await readdir(assetsDir).catch(() => [] as string[]);
  for (const f of files) {
    const base = f.startsWith(".") && f.endsWith(".src") ? f.slice(1, -4) : f;
    if (MANAGED.test(base) && !keep.has(base)) await rm(path.join(assetsDir, f), { force: true });
  }
}

function shortUrl(u: string): string {
  const s = u.replace(/^https:\/\/(raw\.githubusercontent\.com|github\.com)\//, "");
  return s.length > 70 ? `…${s.slice(-69)}` : s;
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]!);
  });
  await Promise.all(workers);
}
