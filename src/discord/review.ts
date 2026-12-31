import path from "node:path";
import { readdir, stat } from "node:fs/promises";
import { AttachmentBuilder, EmbedBuilder, GuildPremiumTier, type Client, type Guild, type Message } from "discord.js";
import { brand } from "../config/brand.js";
import { exists } from "../lib/cache.js";
import { runOk } from "../lib/exec.js";
import { log, UserError } from "../lib/log.js";
import { paths } from "../lib/paths.js";
import { assertFfmpeg, probe } from "../media/ffmpeg.js";
import { readSpec } from "../spec/io.js";
import { discordConfig } from "./config.js";
import { compactEmbed, markReplaced, readReviewState, reviewButtons, WAITING, writeReviewState } from "./decisions.js";
import { explainApiError, P, resolveChannels } from "./permissions.js";

/** Per-file upload limit by server boost level. */
function uploadLimitBytes(guild: Guild): number {
  const mb = guild.premiumTier === GuildPremiumTier.Tier3 ? 100 : guild.premiumTier === GuildPremiumTier.Tier2 ? 50 : 10;
  return mb * 1024 * 1024;
}

/** Re-encode to fit under `limit` bytes (2-pass-free bitrate targeting, 5% headroom). */
async function compressForUpload(input: string, output: string, limit: number): Promise<void> {
  await assertFfmpeg();
  const { duration } = await probe(input);
  const audioKbps = 96;
  const videoKbps = Math.floor(((limit * 0.95 * 8) / 1000 / Math.max(duration, 1)) - audioKbps);
  if (videoKbps < 300) throw new UserError(`out.mp4 is too long (${duration.toFixed(0)}s) to fit Discord's ${Math.round(limit / 1048576)} MB limit at watchable quality.`);
  await runOk("ffmpeg", [
    "-y", "-v", "error", "-i", input,
    "-c:v", "libx264", "-preset", "medium", "-b:v", `${videoKbps}k`, "-maxrate", `${Math.round(videoKbps * 1.15)}k`, "-bufsize", `${videoKbps * 2}k`,
    "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", `${audioKbps}k`, "-movflags", "+faststart",
    output,
  ]);
}

export interface ReviewResult {
  message: Message | null;
  uploadedFile: string;
  compressed: boolean;
}

/**
 * The file to upload for reels/<slug>/out.mp4: the reel itself, or a compressed copy
 * (out.review.mp4, reused while it's newer than out.mp4) when it's over the server's limit.
 */
export async function uploadableVideo(guild: Guild, slug: string, opts: { dryRun?: boolean } = {}): Promise<{ file: string; compressed: boolean }> {
  const video = path.join(paths.reel(slug), "out.mp4");
  if (!(await exists(video))) throw new UserError(`reels/${slug}/out.mp4 doesn't exist yet.`, `Render it first: pnpm reel render ${slug}`);
  const limit = uploadLimitBytes(guild);
  const { size, mtimeMs } = await stat(video);
  if (size <= limit) return { file: video, compressed: false };

  const upload = path.join(paths.reel(slug), "out.review.mp4");
  const fresh = (await exists(upload)) && (await stat(upload)).mtimeMs > mtimeMs;
  log.info(`out.mp4 is ${(size / 1048576).toFixed(1)} MB; server limit is ${limit / 1048576} MB, so uploading a compressed copy`);
  if (!opts.dryRun && !fresh) {
    await compressForUpload(video, upload, limit);
    log.ok(`compressed → reels/${slug}/out.review.mp4 (${((await stat(upload)).size / 1048576).toFixed(1)} MB)`);
  }
  return { file: upload, compressed: true };
}

/**
 * Bring every pending review post to the current layout (repo, video, status), editing the message
 * in place: the video and buttons stay as they are.
 */
export async function refreshReviewPosts(ctx: { client: Client<true>; guild: Guild }): Promise<{ updated: string[]; failed: Array<{ slug: string; error: unknown }> }> {
  const updated: string[] = [];
  const failed: Array<{ slug: string; error: unknown }> = [];
  for (const d of await readdir(paths.reels, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const slug = d.name;
    const state = await readReviewState(slug);
    if (state?.status !== "pending") continue;
    try {
      const channel = await ctx.client.channels.fetch(state.channelId);
      if (!channel?.isTextBased()) throw new UserError(`The review channel for ${slug} isn't reachable.`);
      const message = await channel.messages.fetch(state.messageId);
      if (!message.embeds[0]) throw new UserError(`The review post for ${slug} has no embed.`);
      await message.edit({ embeds: [compactEmbed(message, WAITING, discordConfig.colors.accent)] });
      updated.push(slug);
      log.ok(`${slug}: review post updated → ${message.url}`);
    } catch (error) {
      failed.push({ slug, error });
      log.error(`${slug}: ${(error as Error).message}`);
    }
  }
  return { updated, failed };
}

/**
 * Upload reels/<slug>/out.mp4 to #review-queue (just the repo and a status line), with
 * Approve / Remake / Reject buttons (handled by the bot, see decisions.ts).
 */
export async function postForReview(ctx: { client: Client<true>; guild: Guild }, slug: string, opts: { dryRun?: boolean; requestedBy?: string; fromStack?: boolean } = {}): Promise<ReviewResult> {
  const spec = await readSpec(slug);
  const channels = await resolveChannels(ctx.guild, [{ key: "reviewQueue", perms: [P.view, P.send, P.embed, P.attach], purpose: "upload reels for review" }]);
  const channel = channels.get("reviewQueue")!;
  if (!channel.isTextBased() || !("send" in channel)) throw new UserError(`#${channel.name} is not a text channel.`);
  log.ok(`permissions OK in #${channel.name}`);

  const { file: upload, compressed } = await uploadableVideo(ctx.guild, slug, opts);

  const embed = new EmbedBuilder()
    .setColor(discordConfig.colors.accent)
    .setAuthor({ name: `${brand.emoji} New reel ready for review` })
    .setTitle(spec.repo.fullName)
    .setURL(spec.repo.url)
    .addFields({ name: "Status", value: WAITING })
    .setFooter({ text: `${opts.fromStack ? "from the reel stack" : opts.requestedBy ? `/reel by ${opts.requestedBy}` : `pnpm reel render ${slug}`}${compressed ? " · compressed for upload" : ""}` });

  if (opts.dryRun) {
    log.info(`would post ${path.basename(upload)} to #${channel.name}`);
    return { message: null, uploadedFile: upload, compressed };
  }

  let message: Message;
  try {
    message = await channel.send({
      embeds: [embed],
      files: [new AttachmentBuilder(upload, { name: `${slug}.mp4` })],
      components: [reviewButtons(slug)],
      allowedMentions: { parse: [] },
    });
  } catch (err) {
    return explainApiError(err, `upload the reel to #${channel.name}`);
  }
  log.ok(`posted to #${channel.name} → ${message.url}`);
  // A newer post replaces an older pending one for the same reel.
  const previous = await readReviewState(slug);
  await writeReviewState(slug, { messageId: message.id, channelId: channel.id, url: message.url, postedAt: new Date().toISOString(), status: "pending" });
  if ((previous?.status === "pending" || previous?.status === "remaking") && previous.messageId !== message.id) await markReplaced(ctx, previous, message.url);
  return { message, uploadedFile: upload, compressed };
}
