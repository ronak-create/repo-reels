import pc from "picocolors";
import { withDiscord } from "../../discord/client.js";
import { postForReview } from "../../discord/review.js";
import { log } from "../../lib/log.js";
import { makeReel, MAKE_STAGES } from "../../pipeline/makeReel.js";
import { parseTier } from "./init.js";

/** `reel make <url>`: init → script → render → post to #review-queue, in one go. */
export async function makeCommand(repoUrl: string, opts: { tier?: string; force?: boolean; post?: boolean }): Promise<void> {
  const t0 = Date.now();
  const result = await makeReel(repoUrl, {
    tier: parseTier(opts.tier),
    force: opts.force,
    // cac sets post=false for --no-post.
    postForReview:
      opts.post === false
        ? undefined
        : (slug) =>
            withDiscord(async (ctx) => {
              log.ok(`logged in as ${ctx.client.user.tag} in "${ctx.guild.name}"`);
              return (await postForReview(ctx, slug)).message?.url;
            }),
    onStage: (stage, state, detail) => {
      if (state === "start") log.heading(`reel make · ${stage}`);
      else if (state === "skipped") log.info(`${stage}: skipped (${detail})`);
    },
  });

  log.heading(`${result.spec.repo.fullName}`);
  if (result.skipped) {
    console.log(` ${pc.red("✖")} No reel: ${result.spec.tier.reason}`);
    process.exitCode = 2;
    return;
  }
  const times = MAKE_STAGES.filter((s) => result.timings[s] !== undefined).map((s) => `${s} ${result.timings[s]!.toFixed(0)}s`);
  console.log(` ${pc.green("✔")} ${pc.bold(`reels/${result.slug}/out.mp4`)} ${pc.dim(`${result.render!.durationSec.toFixed(1)}s`)}`);
  if (result.keptScript) console.log(pc.dim(`   kept the existing script (pass --force to start over)`));
  if (result.reviewUrl) console.log(`   review: ${result.reviewUrl}`);
  console.log(pc.dim(`   ${times.join(" · ")} · total ${((Date.now() - t0) / 1000).toFixed(0)}s`));
}
