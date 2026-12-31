import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir } from "node:fs/promises";

/** Project root, resolved from this file so the CLI works from any cwd. */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export const paths = {
  root: ROOT,
  cache: path.join(ROOT, ".cache"),
  /** Publishing sign-ins (gitignored; unlike .cache/, deleting it means signing in again). */
  auth: path.join(ROOT, ".auth"),
  apiCache: path.join(ROOT, ".cache", "api"),
  downloads: path.join(ROOT, ".cache", "downloads"),
  whisper: path.join(ROOT, ".cache", "whisper"),
  kokoro: path.join(ROOT, ".cache", "kokoro"),
  tts: path.join(ROOT, ".cache", "tts"),
  playwright: path.join(ROOT, ".cache", "playwright"),
  brand: path.join(ROOT, "assets", "brand"),
  music: path.join(ROOT, "music"),
  /** Clone of the private publishing-queue repo (src/queue; gitignored). In the cloud it's checked out here too. */
  queue: path.join(ROOT, ".queue"),
  reels: path.join(ROOT, "reels"),
  reel: (slug: string) => path.join(ROOT, "reels", slug),
  spec: (slug: string) => path.join(ROOT, "reels", slug, "spec.json"),
} as const;

export async function ensureDir(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  return dir;
}

/** Forward-slash path relative to `base`, safe to store in JSON and use as a URL path. */
export function toPosixRelative(base: string, target: string): string {
  return path.relative(base, target).split(path.sep).join("/");
}
