import cac from "cac";
import pc from "picocolors";
import { log, UserError } from "../lib/log.js";
import { withDiscord } from "./client.js";
import { postForReview } from "./review.js";

const cli = cac("discord");

cli
  .command("review <slug>", "Upload reels/<slug>/out.mp4 to #review-queue with Approve / Remake / Reject")
  .option("--dry-run", "Check permissions and file size, without posting")
  .action(async (slug: string, opts: { dryRun?: boolean }) => {
    log.step(`Posting ${slug} for review`);
    await withDiscord(async (ctx) => {
      log.ok(`logged in as ${ctx.client.user.tag} in "${ctx.guild.name}"`);
      await postForReview(ctx, slug, { dryRun: opts.dryRun });
    });
  });

cli.help();

async function main(): Promise<void> {
  try {
    cli.parse(process.argv, { run: false });
    if (!cli.matchedCommand) {
      cli.outputHelp();
      return;
    }
    await cli.runMatchedCommand();
  } catch (err) {
    if (err instanceof UserError) {
      log.error(err.message);
      if (err.hint) console.error(pc.dim(err.hint));
    } else {
      log.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
    }
    process.exitCode = 1;
  }
}

void main();
