import path from "node:path";
import { readJson, writeJson } from "../lib/cache.js";
import { log } from "../lib/log.js";
import { paths } from "../lib/paths.js";
import { readSpec } from "../spec/io.js";
import { instagram } from "./instagram.js";
import type { PlatformId, Published, Publisher } from "./publisher.js";
import { postText } from "./text.js";

export type { PlatformId, Published } from "./publisher.js";

/**
 * Publish an approved reel to every platform that's set up (Instagram; add others here). What went
 * out is recorded in reels/<slug>/published.json, so a retry only does what failed and nothing is
 * ever posted twice.
 */

export const PUBLISHERS: Publisher[] = [instagram];

export type PublishedFile = Partial<Record<PlatformId, Published>> & {
  /** The #featured post, which also hosts the video for Instagram to fetch. */
  featured?: { messageId: string; url: string };
};

const publishedFile = (slug: string) => path.join(paths.reel(slug), "published.json");
export const readPublished = async (slug: string): Promise<PublishedFile> => (await readJson<PublishedFile>(publishedFile(slug))) ?? {};
export const writePublished = (slug: string, p: PublishedFile) => writeJson(publishedFile(slug), p);

/** Platforms that can publish now, and why the others can't. */
export async function readyPublishers(): Promise<{ ready: Publisher[]; notReady: Array<{ publisher: Publisher; why: string }> }> {
  const ready: Publisher[] = [];
  const notReady: Array<{ publisher: Publisher; why: string }> = [];
  for (const p of PUBLISHERS) {
    const why = await p.missingSetup();
    if (why) notReady.push({ publisher: p, why });
    else ready.push(p);
  }
  return { ready, notReady };
}

export interface PublishOutcome {
  /** Everything published so far, including earlier runs. */
  published: PublishedFile;
  /** Platforms that failed this time. */
  failed: Partial<Record<PlatformId, unknown>>;
  /** Platforms skipped because they aren't set up. */
  notSetUp: PlatformId[];
}

export async function publishReel(
  slug: string,
  opts: { onProgress?: (platform: Publisher, msg: string) => void; publicUrl?: () => Promise<string> } = {},
): Promise<PublishOutcome> {
  const spec = await readSpec(slug);
  const video = path.join(paths.reel(slug), "out.mp4");
  const text = postText(spec);
  const published = await readPublished(slug);
  const failed: PublishOutcome["failed"] = {};
  const notSetUp: PlatformId[] = [];

  const save = () => writeJson(publishedFile(slug), published);
  /** The first comment; a failure is noted (and retried next run), never a reason to re-upload. */
  const comment = async (p: Publisher) => {
    if (!p.comment) return;
    const done = published[p.id]!;
    try {
      const commentId = await p.comment(done.id, text.firstComment);
      published[p.id] = { ...done, commentId };
      delete published[p.id]!.commentError;
      log.ok(`${p.label}: first comment posted (pin it in the app; no API can)`);
    } catch (err) {
      published[p.id] = { ...done, commentError: (err as Error).message };
      log.warn(`${p.label}: first comment not posted: ${(err as Error).message}`);
    }
    await save();
  };

  for (const p of PUBLISHERS) {
    if (published[p.id]) {
      log.skip(`${p.label}: already published → ${published[p.id]!.url}`);
      if (!published[p.id]!.commentId) await comment(p);
      continue;
    }
    const why = await p.missingSetup();
    if (why) {
      notSetUp.push(p.id);
      log.skip(`${p.label}: not set up (${why})`);
      continue;
    }
    try {
      const r = await p.publish(video, text, {
        onProgress: (msg) => {
          log.info(`${p.label}: ${msg}`);
          opts.onProgress?.(p, msg);
        },
        publicUrl: opts.publicUrl,
      });
      published[p.id] = { ...r, at: new Date().toISOString() };
      // Saved per platform: a crash after this never re-posts it.
      await save();
      log.ok(`${p.label}: ${r.url}`);
      if (p.comment) opts.onProgress?.(p, "posting the first comment");
      await comment(p);
    } catch (err) {
      failed[p.id] = err;
      log.error(`${p.label}: ${(err as Error).message}`);
    }
  }
  return { published, failed, notSetUp };
}
