import { createHash } from "node:crypto";
import { readFile, writeFile, rename, stat } from "node:fs/promises";
import path from "node:path";
import { ensureDir } from "./paths.js";

export function hash(...parts: Array<string | number | Buffer>): string {
  const h = createHash("sha256");
  for (const p of parts) h.update(typeof p === "number" ? String(p) : p).update("\0");
  return h.digest("hex").slice(0, 24);
}

export async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

/** Write atomically (tmp + rename) so an interrupted run never leaves a half-written cache entry. */
export async function writeFileAtomic(file: string, data: string | Buffer): Promise<void> {
  await ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, file);
}

export async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return undefined;
  }
}

export async function writeJson(file: string, value: unknown): Promise<void> {
  await writeFileAtomic(file, JSON.stringify(value, null, 2) + "\n");
}
