import path from "node:path";
import { readJson, writeJson } from "../lib/cache.js";
import { paths } from "../lib/paths.js";

/**
 * The bot's accepted jobs (queued or running), kept in .cache/bot-jobs.json. A job is removed when
 * it ends, so whatever is left at the next start was cut off by the bot stopping (Ctrl+C, a crash,
 * `--replace`, the machine going to sleep) and gets reported.
 */

export interface Job {
  id: string;
  kind: "reel" | "remake";
  repo: string;
  slug?: string;
  by: string;
  queuedAt: string;
  /** The stage it was in, once started. */
  stage?: string;
}

const file = path.join(paths.cache, "bot-jobs.json");
const jobs = new Map<string, Job>();
let saving: Promise<void> = Promise.resolve();
let seq = 0;

/** Writes go one after another, so the file always ends up matching the map. */
const save = (): Promise<void> => (saving = saving.then(() => writeJson(file, [...jobs.values()])).catch(() => undefined));

export function addJob(job: Omit<Job, "id" | "queuedAt">): Promise<string> {
  const id = `${Date.now()}-${++seq}`;
  jobs.set(id, { ...job, id, queuedAt: new Date().toISOString() });
  return save().then(() => id);
}

export function setJobStage(id: string, stage: string): Promise<void> {
  const job = jobs.get(id);
  if (!job || job.stage === stage) return Promise.resolve();
  job.stage = stage;
  return save();
}

export function endJob(id: string): Promise<void> {
  jobs.delete(id);
  return save();
}

/** Jobs a previous run left unfinished; clears the file. Call once at startup, before taking jobs. */
export async function takeInterrupted(): Promise<Job[]> {
  const left = (await readJson<Job[]>(file)) ?? [];
  await save();
  return left;
}
