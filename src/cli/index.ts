import cac from "cac";
import pc from "picocolors";
import { log, UserError } from "../lib/log.js";
import { doctor } from "./commands/doctor.js";
import { initCommand } from "./commands/init.js";
import { makeCommand } from "./commands/make.js";
import { authCommand, publishCommand, reviewRefreshCommand } from "./commands/publish.js";
import { audioCommand, voicesCommand } from "./commands/audio.js";
import { renderCommand } from "./commands/render.js";
import { batchCommand, discoverCommand, stackCommand } from "./commands/stack.js";
import { queueCommand } from "./commands/queue.js";
import { captionsCommand, humorCommand, scriptCommand } from "./commands/script.js";

const cli = cac("reel");

cli
  .command("init <repoUrl>", "Fetch a GitHub repo, extract media, pick a visual tier and write reels/<slug>/spec.json")
  .option("--tier <tier>", "Force a visual tier (A|B|C|D|R)")
  .option("--force", "Overwrite hand-written fields in an existing spec")
  .action(async (repoUrl: string, opts: { tier?: string; force?: boolean }) => {
    await initCommand(repoUrl, opts);
  });

cli
  .command("script <slug>", "Write hook, caption beats and voice-over script into spec.json with an LLM (Claude, Groq or Gemini: whichever keys .env has)")
  .option("--force", "Replace an existing script")
  .option("--provider <id>", "Use only claude | groq | gemini, no fallback (default: every provider with a key in .env, SCRIPT_PROVIDER first)")
  .option("--model <id>", "Model id for that provider (default: SCRIPT_MODEL, else the provider's default)")
  .option("--style <id>", "Joke style: straight | absurd | pun | relatable | news | stocks | billionaire | meme (default: straight, a calm explainer)")
  .action(async (slug: string, opts: { force?: boolean; provider?: string; model?: string; style?: string }) => {
    await scriptCommand(slug, opts);
  });

cli
  .command("humor", "Fetch and show today's joke material (memes, news, trends, stocks, billionaires, meme templates)")
  .option("--refresh", "Fetch again even if today's material is cached")
  .action(async (opts: { refresh?: boolean }) => {
    await humorCommand(opts);
  });

cli
  .command("captions <slug>", "Write the post text (caption pitch, 5 hashtags) into spec.json; reel script does this too")
  .option("--force", "Replace existing post text")
  .option("--provider <id>", "Use only claude | groq | gemini, no fallback")
  .option("--model <id>", "Model id for that provider")
  .action(async (slug: string, opts: { force?: boolean; provider?: string; model?: string }) => {
    await captionsCommand(slug, opts);
  });

cli
  .command("make <repoUrl>", "Everything in one go: init → script → render → post to #review-queue")
  .option("--tier <tier>", "Force a visual tier (A|B|C|D|R)")
  .option("--force", "Start over: reset hand-written fields and rewrite the script")
  .option("--no-post", "Stop after render (don't post to Discord)")
  .action(async (repoUrl: string, opts: { tier?: string; force?: boolean; post?: boolean }) => {
    await makeCommand(repoUrl, opts);
  });

cli
  .command("publish <slug>", "Publish reels/<slug>/out.mp4 to Instagram Reels (what Discord's Approve does)")
  .option("--dry-run", "Show the caption and first comment, and whether Instagram is set up")
  .action(async (slug: string, opts: { dryRun?: boolean }) => {
    await publishCommand(slug, opts);
  });

cli
  .command("discover", "Search GitHub for repos worth a reel and add them to the stack (data/stack.json)")
  .option("--per-topic <n>", "Repos to add per searched topic (default 8)")
  .option("--topic <topics>", "Comma-separated GitHub topics to search instead of the built-in list")
  .action(async (opts: { perTopic?: string; topic?: string }) => {
    await discoverCommand(opts);
  });

cli
  .command("batch", "Make reels from the stack without posting them; the bot posts a few to #review-queue each day")
  .option("--count <n>", "How many to make (default 10)")
  .option("--when-needed", "Only if the publishing queue has under 2 days of reels left (so what gets posted is never very old)")
  .action(async (opts: { count?: string; whenNeeded?: boolean }) => {
    await batchCommand(opts);
  });

cli.command("stack", "Show the stack: found, made, ready to post, waiting for review").action(async () => {
  await stackCommand();
});

cli
  .command("queue [action] [...slugs]", "Publishing queue in the cloud: add <slugs> | add --waiting | pull (copy the outcome back) | run (the cloud's job); no action shows it")
  .option("--waiting", "With add: every made, unpublished reel (waiting in #review-queue, then the stack's ready ones)")
  .option("--by <name>", "With add: who scheduled them, shown on the review posts (default: the org name)")
  .action(async (action: string | undefined, slugs: string[], opts: { waiting?: boolean; by?: string }) => {
    await queueCommand(action, slugs, opts);
  });

cli.command("review-refresh", "Bring every pending #review-queue post to the current layout in place (video and buttons stay)").action(async () => {
  await reviewRefreshCommand();
});

cli
  .command("auth <platform>", "Sign in for publishing: instagram (checks the token in .env)")
  .action(async (platform: string) => {
    await authCommand(platform);
  });

cli
  .command("render <slug>", "Generate voice-over + captions and render reels/<slug>/out.mp4")
  .option("--stills", "Only render preview stills (one per scene) to reels/<slug>/stills/")
  .option("--safe-area", "Overlay the platform-UI no-text zones (for checking layout)")
  .action(async (slug: string, opts: { stills?: boolean; safeArea?: boolean }) => {
    await renderCommand(slug, opts);
  });

cli
  .command("audio <slug>", "Generate only the voice-over and word-level captions (the first half of render)")
  .action(async (slug: string) => {
    await audioCommand(slug);
  });

cli
  .command("voices <slug>", "Render the reel's script in several Kokoro voices to pick one by ear")
  .option("--voices <list>", "Comma-separated Kokoro voice ids (default: af_heart,af_bella,am_michael,am_fenrir,bm_george)")
  .option("--speed <n>", "Speaking rate multiplier, e.g. 1.1")
  .action(async (slug: string, opts: { voices?: string; speed?: number }) => {
    await voicesCommand(slug, opts);
  });

cli.command("doctor", "Check that required tools are installed").action(async () => {
  const ok = await doctor();
  if (!ok) process.exitCode = 1;
});

cli.help();

async function main(): Promise<void> {
  try {
    cli.parse(process.argv, { run: false });
    if (!cli.matchedCommand) {
      if (cli.args.length > 0) log.error(`Unknown command: ${cli.args[0]}`);
      cli.outputHelp();
      process.exitCode = cli.args.length > 0 ? 1 : 0;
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
