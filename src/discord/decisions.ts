import path from "node:path";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type Message,
  type ModalMessageModalSubmitInteraction,
  type ModalSubmitInteraction,
} from "discord.js";
import { readJson, writeJson } from "../lib/cache.js";
import { log } from "../lib/log.js";
import { paths } from "../lib/paths.js";
import { PUBLISHERS } from "../publish/index.js";
import type { DiscordContext } from "./client.js";
import { discordConfig } from "./config.js";
import { publishWithFeatured } from "./featured.js";
import { errorText, reportFailure } from "./modlog.js";

/**
 * Review decisions on #review-queue posts. Approve publishes (Instagram, see src/publish, with
 * #featured hosting the video; Retry redoes what failed), Reject asks for an optional reason, Remake
 * asks what to change and re-runs the pipeline with a fresh script that follows it (handled by the
 * bot's job queue). Button ids carry the slug and state lives in reels/<slug>/review.json, so
 * buttons keep working across bot restarts.
 */

export type ReviewAction = "approve" | "remake" | "reject" | "retry";

export interface ReviewState {
  messageId: string;
  channelId: string;
  url: string;
  postedAt: string;
  /**
   * held: taken out of the queue by hand, to post later (not waiting, never re-posted by the drip).
   * scheduled: approved into the publishing queue (src/queue), which posts it from the cloud.
   */
  status: "pending" | "approved" | "rejected" | "remaking" | "replaced" | "held" | "scheduled";
  decidedBy?: string;
  decidedAt?: string;
  reason?: string;
  /** The #featured post, once approved. */
  featuredUrl?: string;
  featuredMessageId?: string;
}

const stateFile = (slug: string) => path.join(paths.reel(slug), "review.json");
export const readReviewState = (slug: string) => readJson<ReviewState>(stateFile(slug));
export const writeReviewState = (slug: string, s: ReviewState) => writeJson(stateFile(slug), s);

const PREFIX = "review";
const REASON_MODAL = "reject-reason";
const REMAKE_MODAL = "remake-note";

export function reviewButtons(slug: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`${PREFIX}:approve:${slug}`).setLabel("Approve").setEmoji("✅").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`${PREFIX}:remake:${slug}`).setLabel("Remake").setEmoji("🔁").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`${PREFIX}:reject:${slug}`).setLabel("Reject").setEmoji("❌").setStyle(ButtonStyle.Danger),
  );
}

/** "review:<action>:<slug>" → parts, or null for other components. */
export function parseReviewId(customId: string): { action: ReviewAction | typeof REASON_MODAL | typeof REMAKE_MODAL; slug: string } | null {
  const m = /^review:(approve|remake|reject|retry|reject-reason|remake-note):([a-z0-9._-]+)$/.exec(customId);
  return m ? { action: m[1] as ReviewAction | typeof REASON_MODAL | typeof REMAKE_MODAL, slug: m[2]! } : null;
}

const STATUS = "Status";
export const WAITING = "⏳ Waiting for review";

/** The review post's embed as repo + video + Status. */
export function compactEmbed(message: Message, status: string, color: number): EmbedBuilder {
  return EmbedBuilder.from(message.embeds[0]!)
    .setDescription(null)
    .setColor(color)
    .setFields({ name: STATUS, value: status.slice(0, 1024) });
}

const GREY = 0x6b7280;

/** Edit an older pending post for this reel once a newer one replaces it. */
export async function markReplaced(ctx: DiscordContext, previous: ReviewState, newUrl: string): Promise<void> {
  try {
    const channel = await ctx.guild.channels.fetch(previous.channelId);
    if (!channel?.isTextBased()) return;
    const message = await channel.messages.fetch(previous.messageId);
    await message.edit({ embeds: [compactEmbed(message, `🔁 Replaced by a newer post: ${newUrl}`, GREY)], components: [] });
  } catch (err) {
    log.warn(`couldn't mark the old review post as replaced: ${(err as Error).message}`);
  }
}

/** Put the buttons back on a review post with a warning, and mark the reel pending again. */
async function reopen(message: Message, slug: string, note: string, state: ReviewState | undefined): Promise<void> {
  await message.edit({ embeds: [compactEmbed(message, `⚠️ ${note}`, discordConfig.colors.accent)], components: [reviewButtons(slug)] }).catch(() => undefined);
  if (state) {
    const { decidedBy: _by, decidedAt: _at, ...rest } = state;
    await writeReviewState(slug, { ...rest, status: "pending" });
  }
}

/** Remake opens a form for what to change (optional); the remake starts when it's submitted. */
export async function askRemakeNote(i: ButtonInteraction, slug: string): Promise<void> {
  if (!(await checkPending(i, slug))) return;
  const note = new TextInputBuilder()
    .setCustomId("note")
    .setLabel("What should change? (optional)")
    .setPlaceholder("e.g. punchier hook, mention the plugin system, less about setup")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false)
    .setMaxLength(500);
  await i.showModal(
    new ModalBuilder()
      .setCustomId(`${PREFIX}:${REMAKE_MODAL}:${slug}`)
      .setTitle(`Remake ${slug}`.slice(0, 45))
      .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(note)),
  );
}

/** The note from the Remake form ("" when left empty). */
export const remakeNote = (i: ModalSubmitInteraction) => i.fields.getTextInputValue("note").trim();

/** Shows the review post (from the Remake form) as being remade; returns how to undo that if it fails. */
export async function markRemaking(i: ModalMessageModalSubmitInteraction, slug: string, note: string): Promise<(note: string) => Promise<void>> {
  const state = await readReviewState(slug);
  const asked = note ? ` ("${note.length > 200 ? `${note.slice(0, 200)}…` : note}")` : "";
  await i.update({ embeds: [compactEmbed(i.message, `🔁 Remake requested by ${i.user.username}${asked}: writing a new script…`, GREY)], components: [] });
  if (state) await writeReviewState(slug, { ...state, status: "remaking", decidedBy: i.user.username, decidedAt: new Date().toISOString() });
  return (note) => reopen(i.message, slug, note, state);
}

/** At startup: a remake the bot didn't finish leaves its post without buttons; give them back. */
export async function reopenUnfinishedRemake(ctx: DiscordContext, slug: string, note: string): Promise<boolean> {
  const state = await readReviewState(slug);
  if (state?.status !== "remaking") return false;
  const channel = await ctx.guild.channels.fetch(state.channelId);
  if (!channel?.isTextBased()) return false;
  await reopen(await channel.messages.fetch(state.messageId), slug, note, state);
  return true;
}

/** Only server managers review; everyone else gets a private note. */
export function canReview(i: ButtonInteraction | ModalSubmitInteraction): boolean {
  return Boolean(i.memberPermissions?.has(PermissionFlagsBits.ManageGuild));
}

/**
 * Is this click on the reel's current, undecided post? Answers privately when not. Posts made
 * before the buttons existed have no state; they count as current.
 */
export async function checkPending(i: ButtonInteraction | ModalMessageModalSubmitInteraction, slug: string): Promise<boolean> {
  const state = await readReviewState(slug);
  if (!state || (state.messageId === i.message.id && state.status === "pending")) return true;
  const why = state.messageId !== i.message.id ? `a newer post replaced this one: ${state.url}` : `it's already ${state.status}${state.decidedBy ? ` (by ${state.decidedBy})` : ""}.`;
  await i.reply({ content: `This reel can't be reviewed here: ${why}`, flags: MessageFlags.Ephemeral });
  return false;
}

/**
 * Publish an approved reel (Instagram, with #featured hosting the video) and show the outcome on the
 * review post: links, plus a Retry button for whatever failed. The publishing queue calls it with
 * `verb: "Scheduled by"`, no Retry button (the queue retries by itself) and no message for reels that
 * never had a review post. Returns true when nothing failed.
 */
async function publishAndShow(
  ctx: DiscordContext,
  message: Message | null,
  slug: string,
  by: string,
  opts: { verb?: string; retryButton?: boolean } = {},
): Promise<boolean> {
  const approvedBy = `${opts.verb ?? "Approved by"} ${by}`;
  const show = (status: string, color: number, retry = false) =>
    message
      ?.edit({ embeds: [compactEmbed(message, status, color)], components: retry && opts.retryButton !== false ? [retryButton(slug)] : [] })
      .catch(() => undefined);

  let state = (await readReviewState(slug)) ?? (message ? fallbackState(message) : undefined);
  const { outcome, featuredUrl, featuredError } = await publishWithFeatured(ctx, slug, {
    onProgress: (msg) => void show(`⏳ ${approvedBy}: ${msg}…`, discordConfig.colors.green),
    knownFeatured: state?.featuredUrl && state.featuredMessageId ? { messageId: state.featuredMessageId, url: state.featuredUrl } : undefined,
  });
  if (featuredUrl && state) {
    state = { ...state, featuredUrl };
    await writeReviewState(slug, state);
  }

  const problems: string[] = [];
  const failures: Array<[string, unknown]> = [
    ...(featuredError !== undefined ? [["#featured", featuredError] as [string, unknown]] : []),
    ...PUBLISHERS.filter((p) => outcome.failed[p.id] !== undefined).map((p) => [p.label, outcome.failed[p.id]] as [string, unknown]),
  ];
  for (const [where, err] of failures) {
    const logUrl = await reportFailure(ctx, { what: `publish to ${where}`, repo: slug, by, error: err });
    problems.push(`${where} failed: ${errorText(err).split("\n")[0]}${logUrl ? ` ([details](${logUrl}))` : ""}`);
  }

  const featuredLink = state?.featuredUrl ?? featuredUrl;
  const links = [
    ...(featuredLink ? [`[#featured](${featuredLink})`] : []),
    ...PUBLISHERS.filter((p) => outcome.published[p.id]).map((p) => `[${p.label}](${outcome.published[p.id]!.url})`),
  ];
  const notSetUp = PUBLISHERS.filter((p) => outcome.notSetUp.includes(p.id)).map((p) => p.label);
  // The repo comment can be posted but not pinned (no API for it), so say where to pin it.
  const commented = PUBLISHERS.filter((p) => outcome.published[p.id]?.commentId).map((p) => `[${p.label}](${outcome.published[p.id]!.url})`);
  const commentFailed = PUBLISHERS.filter((p) => outcome.published[p.id]?.commentError).map((p) => `${p.label}: ${outcome.published[p.id]!.commentError!.split("\n")[0]}`);
  const lines = [
    `${problems.length ? "⚠️" : "✅"} ${approvedBy}${links.length ? ` · ${links.join(" · ")}` : ""}`,
    ...problems.map((p) => `⚠️ ${p}`),
    ...(commented.length ? [`💬 Repo comment posted; pin it: ${commented.join(" · ")}`] : []),
    ...commentFailed.map((c) => `💬 Repo comment not posted on ${c}`),
    ...(notSetUp.length ? [`(not set up yet: ${notSetUp.join(", ")})`] : []),
  ];
  const retry = problems.length > 0 || commentFailed.length > 0;
  await show(lines.join("\n"), problems.length ? discordConfig.colors.accent : discordConfig.colors.green, retry);
  log.ok(`${slug}: ${approvedBy.toLowerCase()}${problems.length ? ` (${problems.length} failed)` : ""}`);
  return problems.length === 0;
}

/** The reel's review post, or null when it has none (made by `reel batch`) or it was deleted. */
async function reviewMessage(ctx: DiscordContext, state: ReviewState | undefined): Promise<Message | null> {
  if (!state) return null;
  try {
    const channel = await ctx.client.channels.fetch(state.channelId);
    return channel?.isTextBased() ? await channel.messages.fetch(state.messageId) : null;
  } catch {
    return null;
  }
}

/** Scheduled into the publishing queue: the review post says when and loses its buttons, so nobody Approves it twice. */
export async function markScheduled(ctx: DiscordContext, slug: string, when: string, by: string): Promise<void> {
  const state = await readReviewState(slug);
  if (!state || (state.status !== "pending" && state.status !== "scheduled")) return;
  const message = await reviewMessage(ctx, state);
  if (message?.embeds[0]) await message.edit({ embeds: [compactEmbed(message, `🗓️ Scheduled by ${by}: goes out ${when}`, discordConfig.colors.green)], components: [] });
  await writeReviewState(slug, { ...state, status: "scheduled", decidedBy: by, decidedAt: new Date().toISOString() });
}

/** The publishing queue's turn for a reel (src/queue): publish it and show the outcome on its review post, if any. */
export async function publishScheduled(ctx: DiscordContext, slug: string, by: string): Promise<boolean> {
  const message = await reviewMessage(ctx, await readReviewState(slug));
  return publishAndShow(ctx, message, slug, by, { verb: "Scheduled by", retryButton: false });
}

export async function approve(ctx: DiscordContext, i: ButtonInteraction, slug: string): Promise<void> {
  if (!(await checkPending(i, slug))) return;
  // Uploads take longer than Discord's 3-second reply window, so answer first.
  await i.update({ embeds: [compactEmbed(i.message, `⏳ Approved by ${i.user.username}: publishing…`, discordConfig.colors.green)], components: [] });
  const state = (await readReviewState(slug)) ?? fallbackState(i.message);
  await writeReviewState(slug, { ...state, status: "approved", decidedBy: i.user.username, decidedAt: new Date().toISOString() });
  await publishAndShow(ctx, i.message, slug, i.user.username);
}

/** Retry: publish only what failed after an approval (published.json skips the rest). */
export async function retryPublish(ctx: DiscordContext, i: ButtonInteraction, slug: string): Promise<void> {
  const state = await readReviewState(slug);
  if (state?.status !== "approved" || state.messageId !== i.message.id) {
    await i.reply({ content: "Nothing to retry on this post.", flags: MessageFlags.Ephemeral });
    return;
  }
  await i.update({ embeds: [compactEmbed(i.message, `⏳ Retry by ${i.user.username}: publishing what failed…`, discordConfig.colors.green)], components: [] });
  await publishAndShow(ctx, i.message, slug, state.decidedBy ?? i.user.username);
}

function retryButton(slug: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`${PREFIX}:retry:${slug}`).setLabel("Retry what failed").setEmoji("🔁").setStyle(ButtonStyle.Primary),
  );
}

/** Reject opens a form for an optional reason; the decision is recorded when it's submitted. */
export async function askRejectReason(i: ButtonInteraction, slug: string): Promise<void> {
  if (!(await checkPending(i, slug))) return;
  const reason = new TextInputBuilder()
    .setCustomId("reason")
    .setLabel("Why? (optional, helps tune the scripts)")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false)
    .setMaxLength(500);
  await i.showModal(
    new ModalBuilder()
      .setCustomId(`${PREFIX}:${REASON_MODAL}:${slug}`)
      .setTitle(`Reject ${slug}`.slice(0, 45))
      .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(reason)),
  );
}

export async function reject(i: ModalSubmitInteraction, slug: string): Promise<void> {
  if (!i.isFromMessage()) return;
  const reason = i.fields.getTextInputValue("reason").trim();
  await i.update({ embeds: [compactEmbed(i.message, `❌ Rejected by ${i.user.username}${reason ? `: ${reason}` : ""}`, GREY)], components: [] });
  const state = await readReviewState(slug);
  await writeReviewState(slug, {
    ...(state ?? { messageId: i.message.id, channelId: i.message.channelId, url: i.message.url, postedAt: i.message.createdAt.toISOString() }),
    status: "rejected",
    decidedBy: i.user.username,
    decidedAt: new Date().toISOString(),
    ...(reason ? { reason } : {}),
  });
  log.ok(`rejected ${slug} by ${i.user.tag}${reason ? `: ${reason}` : ""}`);
}

function fallbackState(message: Message): ReviewState {
  return { messageId: message.id, channelId: message.channelId, url: message.url, postedAt: message.createdAt.toISOString(), status: "pending" };
}
