import path from "node:path";
import { copyFile, rm, utimes } from "node:fs/promises";
import org from "../../org.config.json";
import { exists, readJson, writeJson } from "../lib/cache.js";
import { run, runOk } from "../lib/exec.js";
import { log, UserError } from "../lib/log.js";
import { ensureDir, paths } from "../lib/paths.js";
import { withDiscord } from "../discord/client.js";
import { markScheduled, publishScheduled, readReviewState } from "../discord/decisions.js";
import { errorText, reportFailure } from "../discord/modlog.js";
import { uploadableVideo } from "../discord/review.js";
import { PUBLISHERS, readPublished } from "../publish/index.js";
import { MAX_ATTEMPTS, nextFree, pickNext, pickRetry, timeLabel, type QueueFile, type QueueItem } from "./schedule.js";

/**
 * The publishing queue: approved reels go out on a schedule from the cloud, so posting doesn't need
 * the laptop on. A private repo (org.config.json → queue.repo) holds schedule.json and each queued
 * reel's files; its GitHub Actions workflow (queue-template/) runs `reel queue run`, which publishes
 * the one reel that's due (the same path as Approve: #featured, Instagram, the review post) and
 * commits the outcome back. The laptop only adds reels (`reel queue add`) and, later, copies the
 * outcome back (`reel queue pull`).
 */

export const QUEUE_REPO: string = org.queue.repo;
const scheduleFile = () => path.join(paths.queue, "schedule.json");
export const queued = (slug: string) => path.join(paths.queue, "reels", slug);
/** Local marker: in the queue, so the bot's drip never posts it to #review-queue. */
const markerFile = (slug: string) => path.join(paths.reel(slug), "scheduled.json");

/** Files a queued reel needs in the cloud. */
const REEL_FILES = ["out.mp4", "out.review.mp4", "spec.json", "review.json", "published.json"];
/** What a run changes, copied back to the queue and later to the laptop. */
const STATE_FILES = ["review.json", "published.json"];

const git = (...args: string[]) => runOk("git", ["-C", paths.queue, ...args]);

export const readQueue = async (): Promise<QueueFile> => (await readJson<QueueFile>(scheduleFile())) ?? { items: [] };
const writeQueue = (q: QueueFile) => writeJson(scheduleFile(), q);

/** Clone the queue repo into .queue/, or bring it up to date. */
export async function syncClone(): Promise<void> {
  if (await exists(path.join(paths.queue, ".git"))) {
    await git("pull", "--rebase", "--quiet");
    return;
  }
  if (!QUEUE_REPO) throw new UserError("No publishing queue set up.", "Set queue.repo in org.config.json, then: bash scripts/queue-setup.sh (README → Publishing queue).");
  await runOk("git", ["clone", "--quiet", `https://github.com/${QUEUE_REPO}.git`, paths.queue]);
}

/** Commit everything in .queue/ and push, rebasing over a run that pushed in between. */
async function commitAndPush(message: string): Promise<void> {
  await git("add", "-A");
  if ((await run("git", ["-C", paths.queue, "diff", "--cached", "--quiet"])).code === 0) return;
  await git("commit", "--quiet", "-m", message);
  for (let attempt = 1; ; attempt++) {
    const res = await run("git", ["-C", paths.queue, "push", "--quiet"]);
    if (res.code === 0) return;
    if (attempt >= 3) throw new Error(`git push failed: ${res.stderr.trim()}`);
    await git("pull", "--rebase", "--quiet");
  }
}

async function copyFiles(names: string[], from: string, to: string): Promise<void> {
  await ensureDir(to);
  for (const name of names) if (await exists(path.join(from, name))) await copyFile(path.join(from, name), path.join(to, name));
}

/** Why this reel can't be queued, or null. */
async function notQueueable(slug: string, q: QueueFile): Promise<string | null> {
  if (q.items.some((i) => i.slug === slug)) return "already in the queue";
  if (!(await exists(path.join(paths.reel(slug), "out.mp4")))) return "no out.mp4 (render it first)";
  const published = await readPublished(slug);
  const on = PUBLISHERS.filter((p) => published[p.id]).map((p) => p.label);
  if (on.length) return `already published (${on.join(", ")})`;
  const status = (await readReviewState(slug))?.status;
  if (status && status !== "pending" && status !== "scheduled") return `its review status is "${status}"`;
  return null;
}

/**
 * `reel queue add <slugs...>`: give each reel the next free slot (in the order given), copy its
 * files to the queue repo, push, and mark its review post as scheduled.
 */
export async function addToQueue(slugs: string[], by: string): Promise<QueueItem[]> {
  await syncClone();
  const q = await readQueue();
  const ok: string[] = [];
  for (const slug of slugs) {
    const why = await notQueueable(slug, q);
    if (why) log.skip(`${slug}: ${why}`);
    else ok.push(slug);
  }
  if (!ok.length) throw new UserError("Nothing to add to the queue.");

  return withDiscord(async (ctx) => {
    const at = nextFree(q.items, new Date(), ok.length);
    const added: QueueItem[] = [];
    for (const [n, slug] of ok.entries()) {
      // Discord's upload limit is the server's: make the compressed copy here, where ffmpeg is.
      await uploadableVideo(ctx.guild, slug);
      await copyFiles(REEL_FILES, paths.reel(slug), queued(slug));
      const item: QueueItem = { slug, at: at[n]!, by, attempts: 0 };
      q.items.push(item);
      added.push(item);
      await writeJson(markerFile(slug), { at: item.at, by });
      log.ok(`${slug} → ${timeLabel(item.at)}`);
    }
    await writeQueue(q);
    await commitAndPush(`Queue ${added.length} reel${added.length === 1 ? "" : "s"}: ${timeLabel(added[0]!.at)} → ${timeLabel(added.at(-1)!.at)}`);
    log.ok(`pushed to ${QUEUE_REPO}`);
    for (const item of added) {
      try {
        await markScheduled(ctx, item.slug, timeLabel(item.at), by);
        await copyFiles(["review.json"], paths.reel(item.slug), queued(item.slug));
      } catch (err) {
        log.warn(`${item.slug}: review post not updated: ${(err as Error).message}`);
      }
    }
    await commitAndPush("Review posts marked as scheduled");
    return added;
  });
}

/**
 * `reel queue run` (the cloud workflow): publish the one reel that's due, if any. Its outcome
 * (published.json, review.json, the attempt) is written into .queue/ for the workflow to commit.
 */
export async function runQueue(now = new Date()): Promise<void> {
  const q = await readQueue();
  const item = pickNext(q.items, now);
  if (!item) {
    log.ok("nothing due");
    return;
  }
  const fresh = item.attempts === 0;
  const failures: string[] = [];
  const first = await publishItem(q, item, now);
  if (first) failures.push(first);
  // After a fresh reel, also retry one failed reel (see pickRetry).
  const retry = fresh ? pickRetry(q.items, now, item.slug) : undefined;
  if (retry) {
    const again = await publishItem(q, retry, now);
    if (again) failures.push(again);
  }
  if (failures.length) throw new UserError(failures.join("\n"));
}

/** Publishes one queued reel and records the try; returns the failure text, or undefined when it went out. */
async function publishItem(q: QueueFile, item: QueueItem, now: Date): Promise<string | undefined> {
  const slug = item.slug;
  log.step(`Publishing ${slug} (due ${timeLabel(item.at)}, try ${item.attempts + 1}/${MAX_ATTEMPTS})`);
  await copyFiles(REEL_FILES, queued(slug), paths.reel(slug));
  // A fresh checkout gives both videos the same time; the compressed copy must look newer to be reused.
  const review = path.join(paths.reel(slug), "out.review.mp4");
  if (await exists(review)) await utimes(review, now, new Date(now.getTime() + 60_000));

  item.attempts += 1;
  item.lastTry = now.toISOString();
  await writeQueue(q);

  let ok = false;
  try {
    ok = await withDiscord(async (ctx) => {
      const done = await publishScheduled(ctx, slug, item.by);
      if (!done && item.attempts >= MAX_ATTEMPTS) {
        await reportFailure(ctx, {
          what: "publishing queue",
          repo: slug,
          error: new UserError(
            `Gave up on ${slug} after ${MAX_ATTEMPTS} tries; the queue moves on (the errors are above).`,
            `On the laptop: pnpm reel queue pull, then pnpm reel publish ${slug} (publishes only what's missing).`,
          ),
        });
      }
      return done;
    });
    if (!ok) item.lastError = "publishing failed (see #mod-log)";
  } catch (err) {
    item.lastError = errorText(err).split("\n")[0]!.slice(0, 300);
    log.error(`${slug}: ${item.lastError}`);
  }
  await copyFiles(STATE_FILES, paths.reel(slug), queued(slug));
  if (ok) {
    item.doneAt = new Date().toISOString();
    delete item.lastError;
  } else if (item.attempts >= MAX_ATTEMPTS) {
    item.gaveUpAt = new Date().toISOString();
  }
  await writeQueue(q);
  if (ok) return undefined;
  const failure = `${slug} didn't fully publish (try ${item.attempts}/${MAX_ATTEMPTS}): ${item.lastError}`;
  log.error(failure);
  return failure;
}

/** `reel queue pull`: copy what the cloud published (published.json, review.json) back into reels/. */
export async function pullQueue(): Promise<QueueFile> {
  await syncClone();
  const q = await readQueue();
  for (const item of q.items) {
    if (!item.attempts) continue;
    await copyFiles(STATE_FILES, queued(item.slug), paths.reel(item.slug));
    if (item.doneAt) await rm(markerFile(item.slug), { force: true });
  }
  return q;
}
