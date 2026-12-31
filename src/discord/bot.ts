import path from "node:path";
import pc from "picocolors";
import {
  DiscordAPIError,
  Events,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import { readSpec } from "../spec/io.js";
import { approve, askRejectReason, askRemakeNote, canReview, checkPending, markRemaking, parseReviewId, reject, remakeNote, reopenUnfinishedRemake, retryPublish } from "./decisions.js";
import { readyPublishers } from "../publish/index.js";
import { keepInstagramFresh } from "../publish/instagram.js";
import { parseRepoRef } from "../github/client.js";
import { readJson, writeJson } from "../lib/cache.js";
import { log, UserError } from "../lib/log.js";
import { paths } from "../lib/paths.js";
import { dripCount, makeFromStack, queueNeedsReels, readStack, readyToPost, stackConfig, waitingForReview } from "../source/stack.js";
import { makeReel, MAKE_STAGES, type MakeStage } from "../pipeline/makeReel.js";
import { connectDiscord, type DiscordContext } from "./client.js";
import { ensureSingleBot } from "./instance.js";
import { addJob, endJob, setJobStage, takeInterrupted } from "./jobs.js";
import { checkModLog, errorText, reportFailure } from "./modlog.js";
import { postForReview } from "./review.js";

/**
 * The bot: stays online and turns `/reel url:<github url>` into a reel posted to
 * #review-queue (the same pipeline as `pnpm reel make`). Runs on this machine, since rendering
 * needs the local toolchain. Jobs run one at a time; renders are CPU-heavy.
 */

const reelCommand = new SlashCommandBuilder()
  .setName("reel")
  .setDescription("Make a promo reel from a GitHub repo and post it to #review-queue")
  .addStringOption((o) => o.setName("url").setDescription("GitHub repo, e.g. https://github.com/jqlang/jq").setRequired(true))
  .addBooleanOption((o) => o.setName("redo").setDescription("Start over: rewrite the script even if this repo already has one"))
  // Server managers only; Discord hides the command from everyone else.
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild);

const STAGE_LABEL: Record<MakeStage, string> = { init: "Read the repo", script: "Write the script", render: "Render the reel", post: "Post for review" };

/** The live checklist shown in the requester's private reply. */
class Progress {
  private state = new Map<MakeStage, { icon: string; detail?: string | undefined }>();
  constructor(private readonly repo: string) {}
  set(stage: MakeStage, icon: string, detail?: string): void {
    this.state.set(stage, { icon, detail });
  }
  render(headline: string): string {
    const lines = MAKE_STAGES.map((s) => {
      const st = this.state.get(s);
      return `${st?.icon ?? "▫️"} ${STAGE_LABEL[s]}${st?.detail ? ` · ${st.detail}` : ""}`;
    });
    return `**${this.repo}**: ${headline}\n${lines.join("\n")}`.slice(0, 2000);
  }
}

let queue: Promise<void> = Promise.resolve();
let pending = 0;

async function handleReel(ctx: DiscordContext, i: ChatInputCommandInteraction): Promise<void> {
  const url = i.options.getString("url", true).trim();
  const redo = i.options.getBoolean("redo") ?? false;
  let repo: string;
  try {
    const ref = parseRepoRef(url);
    repo = `${ref.owner}/${ref.repo}`;
  } catch (err) {
    await i.reply({ content: `❌ ${err instanceof Error ? err.message : String(err)}`, flags: MessageFlags.Ephemeral });
    return;
  }

  const ahead = pending++;
  await i.reply({ content: `**${repo}**: ${ahead ? `queued behind ${ahead} other reel${ahead > 1 ? "s" : ""}` : "starting"}…`, flags: MessageFlags.Ephemeral });
  const jobId = await addJob({ kind: "reel", repo, by: i.user.username });
  const progress = new Progress(repo);
  // The reply can only be edited for 15 minutes; failures also go to #mod-log, which has no limit.
  const update = (headline: string) => i.editReply(progress.render(headline)).catch(() => undefined);

  queue = queue.then(async () => {
    log.heading(`/reel ${repo} (requested by ${i.user.tag})`);
    let current: MakeStage | undefined;
    try {
      const result = await makeReel(url, {
        force: redo,
        postForReview: async (slug) => (await postForReview(ctx, slug, { requestedBy: i.user.username })).message?.url,
        onStage: (stage, state, detail) => {
          if (state === "start") void setJobStage(jobId, (current = stage));
          progress.set(stage, state === "start" ? "⏳" : state === "done" ? "✅" : "⏭️", detail);
          void update("working…");
        },
      });
      if (result.skipped) await update(`❌ no reel: ${result.spec.tier.reason}`);
      else await update(`✅ done (${result.render!.durationSec.toFixed(1)}s reel)${result.reviewUrl ? `\n${result.reviewUrl}` : ""}`);
    } catch (err) {
      log.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
      if (current) progress.set(current, "❌");
      const logUrl = await reportFailure(ctx, { what: "/reel", repo, stage: current && STAGE_LABEL[current], by: i.user.username, error: err });
      await update(`❌ failed: ${errorText(err)}${logUrl ? `\nLogged in #mod-log: ${logUrl}` : ""}`);
    } finally {
      pending--;
      await endJob(jobId);
    }
  });
}

/** Approve / Remake / Reject on #review-queue posts (server managers only). */
async function handleReview(ctx: DiscordContext, i: ButtonInteraction | ModalSubmitInteraction, action: string, slug: string): Promise<void> {
  if (!canReview(i)) {
    await i.reply({ content: "Only server managers can review reels.", flags: MessageFlags.Ephemeral });
    return;
  }
  if (i.isButton()) {
    if (action === "approve") return approve(ctx, i, slug);
    if (action === "retry") return retryPublish(ctx, i, slug);
    if (action === "reject") return askRejectReason(i, slug);
    if (action === "remake") return askRemakeNote(i, slug);
    return;
  }
  if (action === "reject-reason") return reject(i, slug);
  if (action !== "remake-note" || !i.isFromMessage() || !(await checkPending(i, slug))) return;

  // Remake: same pipeline as /reel with a fresh script that follows the note; the new post replaces this one.
  const note = remakeNote(i);
  const undo = await markRemaking(i, slug, note);
  const spec = await readSpec(slug);
  const repo = spec.repo.fullName;
  pending++;
  const jobId = await addJob({ kind: "remake", repo, slug, by: i.user.username });
  queue = queue.then(async () => {
    log.heading(`remake ${slug} (requested by ${i.user.tag}${note ? `: ${note}` : ""})`);
    let current: MakeStage | undefined;
    try {
      await makeReel(spec.repo.url, {
        newScript: true,
        ...(note ? { feedback: note } : {}),
        postForReview: async (s) => (await postForReview(ctx, s, { requestedBy: i.user.username })).message?.url,
        onStage: (stage, state) => {
          if (state === "start") void setJobStage(jobId, (current = stage));
        },
      });
    } catch (err) {
      log.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
      const logUrl = await reportFailure(ctx, { what: "remake", repo, stage: current && STAGE_LABEL[current], by: i.user.username, error: err });
      await undo(`Remake failed: ${errorText(err)}${logUrl ? ` · ${logUrl}` : ""}`);
    } finally {
      pending--;
      await endJob(jobId);
    }
  });
}

/**
 * Once a day (after stackConfig.dripHour, or at start-up if that was missed): top #review-queue up
 * from the reel stack, then make a few more reels if the ready pile is getting short. Runs in the job
 * queue, so it never renders at the same time as a /reel.
 */
const DRIP_FILE = path.join(paths.cache, "drip.json");
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

async function dripIfDue(ctx: DiscordContext): Promise<void> {
  const today = localDay();
  if ((await readJson<{ day: string }>(DRIP_FILE))?.day === today || new Date().getHours() < stackConfig.dripHour) return;
  await writeJson(DRIP_FILE, { day: today });
  pending++;
  queue = queue.then(async () => {
    try {
      const ready = await readyToPost();
      const n = dripCount((await waitingForReview()).length, ready.length);
      log.heading(`daily stack: posting ${n} for review (${ready.length} ready)`);
      for (const slug of ready.slice(0, n)) {
        try {
          await postForReview(ctx, slug, { fromStack: true });
        } catch (err) {
          await reportFailure(ctx, { what: "daily stack: post for review", repo: slug, error: err });
        }
      }
      const left = ready.length - n;
      if (left >= stackConfig.readyMin) return;
      // While the publishing queue is well stocked, wait: reels made close to their slot get fresh jokes.
      const { need, daysLeft } = await queueNeedsReels();
      if (!need) {
        log.info(`daily stack: not making more, the publishing queue has ${daysLeft.toFixed(1)} days left`);
        return;
      }
      const want = Math.min(stackConfig.refillPerDay, stackConfig.readyMin - left);
      log.heading(`daily stack: making ${want} more (${left} ready)`);
      const r = await makeFromStack(want);
      log.ok(`daily stack: made ${r.made.length}, skipped ${r.skipped.length}, failed ${r.failed.length}${r.stoppedBy ? `, stopped: ${r.stoppedBy}` : ""}`);
      if (!(await readStack()).some((e) => e.status === "new")) {
        await reportFailure(ctx, { what: "daily stack", error: new UserError("The stack has no repos left to make.", "Find more: pnpm reel discover") });
      }
    } catch (err) {
      log.error(`daily stack: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
      await reportFailure(ctx, { what: "daily stack", error: err });
    } finally {
      pending--;
    }
  });
}

/** Report jobs the previous run didn't finish, and give an unfinished remake's post its buttons back. */
async function reportInterrupted(ctx: DiscordContext): Promise<void> {
  for (const job of await takeInterrupted()) {
    const where = job.stage ? (STAGE_LABEL[job.stage as MakeStage] ?? job.stage) : "waiting in the queue";
    let next = "Run /reel again.";
    if (job.kind === "remake" && job.slug) {
      const reopened = await reopenUnfinishedRemake(ctx, job.slug, `Remake didn't finish: the bot stopped (${where}). Click Remake to try again.`).catch(() => false);
      next = reopened ? "Its review post has the buttons back; click Remake again." : "Run /reel again.";
    }
    log.warn(`unfinished from the last run: ${job.kind} ${job.repo} (${where})`);
    await reportFailure(ctx, {
      what: job.kind === "reel" ? "/reel" : "remake",
      repo: job.repo,
      stage: where,
      by: job.by,
      error: new UserError(`The bot stopped before this ${job.kind} finished (queued ${job.queuedAt}).`, next),
    });
  }
}

async function main(): Promise<void> {
  await ensureSingleBot({ replace: process.argv.includes("--replace") });
  const ctx = await connectDiscord();
  log.ok(`logged in as ${ctx.client.user.tag} in "${ctx.guild.name}"`);
  try {
    // Guild commands appear immediately (global ones can take an hour).
    await ctx.guild.commands.set([reelCommand.toJSON()]);
  } catch (err) {
    await ctx.client.destroy();
    if (err instanceof DiscordAPIError && err.code === 50001) {
      throw new UserError(
        "The bot isn't allowed to add slash commands to this server.",
        `Re-invite it with the commands scope (keeps its roles): https://discord.com/oauth2/authorize?client_id=${ctx.client.user.id}&scope=bot%20applications.commands`,
      );
    }
    throw err;
  }
  if (await checkModLog(ctx)) log.ok("failures will be reported in #mod-log");
  const { ready, notReady } = await readyPublishers();
  log.ok(`Approve publishes to: #featured${ready.map((p) => `, ${p.label}`).join("")}`);
  for (const { publisher, why } of notReady) log.skip(`${publisher.label} not set up: ${why}`);
  // Instagram tokens last 60 days; refresh weekly even when nothing gets approved.
  const freshen = () => keepInstagramFresh().catch((err: unknown) => void reportFailure(ctx, { what: "Instagram token refresh", error: err }));
  await freshen();
  setInterval(freshen, 24 * 3600 * 1000).unref();
  await reportInterrupted(ctx);
  log.ok(`/reel is registered. Waiting for requests (Ctrl+C to stop).`);
  const drip = () => dripIfDue(ctx).catch((err: unknown) => void reportFailure(ctx, { what: "daily stack", error: err }));
  await drip();
  setInterval(drip, 30 * 60 * 1000).unref();

  ctx.client.on(Events.InteractionCreate, (i) => {
    const fail = (what: string, repo?: string) => (err: unknown) => {
      log.error(`${what}: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
      void reportFailure(ctx, { what, repo, by: i.user.username, error: err });
    };
    if (i.isChatInputCommand() && i.commandName === "reel") {
      handleReel(ctx, i).catch(fail("/reel", i.options.getString("url") ?? undefined));
      return;
    }
    if (!i.isButton() && !i.isModalSubmit()) return;
    const id = parseReviewId(i.customId);
    if (!id) return;
    handleReview(ctx, i, id.action, id.slug).catch(fail(`review button: ${id.action}`, id.slug));
  });
  ctx.client.on(Events.Error, (err) => {
    log.error(`Discord connection: ${err.message}`);
    void reportFailure(ctx, { what: "bot: Discord connection", error: err });
  });
  process.on("unhandledRejection", (err) => {
    log.error(`unhandled: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    void reportFailure(ctx, { what: "bot: unhandled error", error: err });
  });

  process.once("SIGINT", () => {
    log.info(pending ? `stopping (${pending} unfinished, reported in #mod-log at the next start)` : "stopping");
    void ctx.client.destroy().finally(() => process.exit(130));
  });
}

main().catch((err) => {
  if (err instanceof UserError) {
    log.error(err.message);
    if (err.hint) console.error(pc.dim(err.hint));
  } else {
    log.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  }
  process.exitCode = 1;
});
