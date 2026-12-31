import pc from "picocolors";
import { log, UserError } from "../../lib/log.js";
import { withDiscord } from "../../discord/client.js";
import { publishWithFeatured } from "../../discord/featured.js";
import { refreshReviewPosts } from "../../discord/review.js";
import { PUBLISHERS, readyPublishers } from "../../publish/index.js";
import { signInInstagram } from "../../publish/instagram.js";
import { postText } from "../../publish/text.js";
import { readSpec } from "../../spec/io.js";

export async function authCommand(platform: string): Promise<void> {
  const p = platform.toLowerCase();
  log.step(`Signing in: ${p}`);
  if (p === "instagram") return signInInstagram();
  throw new UserError(`Unknown platform: ${platform}.`, "Use: instagram");
}

/** `reel publish <slug>`: what the Approve button does, without clicking it. */
export async function publishCommand(slug: string, opts: { dryRun?: boolean }): Promise<void> {
  if (opts.dryRun) {
    const text = postText(await readSpec(slug));
    log.step(`What ${slug} would be published with`);
    console.log(`\n${pc.bold("Instagram caption")}\n${text.caption}`);
    console.log(`\n${pc.bold("First comment")} (pin it by hand)\n${text.firstComment}`);
    console.log(pc.dim(`\nPost text: ${text.source === "written" ? "written by the LLM (spec.post)" : `template (write it: pnpm reel captions ${slug})`}\n`));
    const { ready, notReady } = await readyPublishers();
    for (const p of ready) log.ok(`${p.label}: ready`);
    for (const { publisher, why } of notReady) log.skip(`${publisher.label}: ${why}`);
    return;
  }
  log.step(`Publishing ${slug}`);
  // Same as Approve: #featured first (it hosts the video Instagram fetches), then Instagram.
  const { outcome, featuredUrl, featuredError } = await withDiscord((ctx) => publishWithFeatured(ctx, slug, { onProgress: (msg) => log.info(msg) }));
  if (featuredUrl) log.ok(`#featured: ${featuredUrl}`);
  if (featuredError !== undefined) log.error(`#featured: ${(featuredError as Error).message}`);
  const failed = [...(featuredError !== undefined ? ["#featured"] : []), ...Object.keys(outcome.failed)];
  if (failed.length) throw new UserError(`Publishing failed on ${failed.join(", ")}.`, `Fix the error above and re-run; whatever already went out is skipped.`);
  if (!PUBLISHERS.some((p) => outcome.published[p.id])) throw new UserError("No platform is set up for publishing.", "See README → Instagram.");
}

/** `reel review-refresh`: pending review posts get the current layout (repo, video, status). */
export async function reviewRefreshCommand(): Promise<void> {
  log.step("Updating pending review posts");
  const { updated, failed } = await withDiscord((ctx) => refreshReviewPosts(ctx));
  if (failed.length) throw new UserError(`${failed.length} review post${failed.length === 1 ? "" : "s"} couldn't be updated: ${failed.map((f) => f.slug).join(", ")}.`);
  log.ok(updated.length ? `${updated.length} pending review post${updated.length === 1 ? "" : "s"} updated` : "no pending review posts");
}
