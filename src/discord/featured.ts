import { AttachmentBuilder, DiscordAPIError, EmbedBuilder, type Message } from "discord.js";
import { UserError } from "../lib/log.js";
import { brand } from "../config/brand.js";
import { builderDisplayName } from "../lib/text.js";
import { PUBLISHERS, publishReel, readPublished, writePublished, type PublishedFile, type PublishOutcome } from "../publish/index.js";
import { readSpec } from "../spec/io.js";
import type { DiscordContext } from "./client.js";
import { discordConfig } from "./config.js";
import { explainApiError, P, resolveChannels } from "./permissions.js";
import { uploadableVideo } from "./review.js";

/**
 * Publishing with #featured: the #featured post goes up first because its attachment is the public
 * URL Instagram fetches the video from (Instagram Login can't take a direct upload), then the
 * Reel is published, then the post is edited to link it. Used by Approve/Retry and `reel publish`.
 */

/** Post the reel to #featured, or edit the existing post (found via published.json) to update its links. */
async function postOrUpdateFeatured(ctx: DiscordContext, slug: string, published: PublishedFile): Promise<Message> {
  const spec = await readSpec(slug);
  const channel = (await resolveChannels(ctx.guild, [{ key: "featured", perms: [P.view, P.send, P.embed, P.attach], purpose: "post approved reels" }])).get("featured")!;
  if (!channel.isTextBased() || !("send" in channel)) throw new UserError(`#${channel.name} is not a text channel.`);
  const builder = builderDisplayName(spec.owner.name ?? spec.owner.login);
  const watch = PUBLISHERS.filter((p) => published[p.id]).map((p) => `[${p.label}](${published[p.id]!.url})`);
  const embed = new EmbedBuilder()
    .setColor(discordConfig.colors.green)
    .setAuthor({ name: `${brand.emoji} Featured reel` })
    .setTitle(spec.repo.fullName)
    .setURL(spec.repo.url)
    .setDescription(spec.repo.description ?? null)
    .addFields(
      { name: "Built by", value: `${builder} ([@${spec.owner.login}](${spec.owner.url}))`, inline: true },
      { name: "Repo", value: `★ ${spec.repo.stars.toLocaleString("en-US")} · ${spec.repo.language ?? "?"}`, inline: true },
      ...(watch.length ? [{ name: "Watch", value: watch.join(" · "), inline: true }] : []),
    );
  try {
    if (published.featured) {
      try {
        const message = await channel.messages.fetch(published.featured.messageId);
        return await message.edit({ embeds: [embed] });
      } catch (err) {
        // Deleted by hand: post it again.
        if (!(err instanceof DiscordAPIError && err.code === 10008)) throw err;
      }
    }
    const { file } = await uploadableVideo(ctx.guild, slug);
    return await channel.send({ embeds: [embed], files: [new AttachmentBuilder(file, { name: `${slug}.mp4` })], allowedMentions: { parse: [] } });
  } catch (err) {
    return explainApiError(err, `post the reel to #${channel.name}`);
  }
}

export interface FeaturedPublish {
  outcome: PublishOutcome;
  featuredUrl?: string;
  /** Posting to #featured failed (Instagram can't publish without it). */
  featuredError?: unknown;
}

export async function publishWithFeatured(
  ctx: DiscordContext,
  slug: string,
  opts: { onProgress?: (msg: string) => void; knownFeatured?: { messageId: string; url: string } | undefined } = {},
): Promise<FeaturedPublish> {
  const before = await readPublished(slug);
  // Reels approved before published.json tracked #featured: reuse that post instead of a second one.
  if (!before.featured && opts.knownFeatured) await writePublished(slug, { ...before, featured: opts.knownFeatured });

  opts.onProgress?.("posting to #featured");
  let featured: Message | null = null;
  let featuredError: unknown;
  try {
    featured = await postOrUpdateFeatured(ctx, slug, await readPublished(slug));
    await writePublished(slug, { ...(await readPublished(slug)), featured: { messageId: featured.id, url: featured.url } });
  } catch (err) {
    featuredError = err;
  }

  const publicUrl = async (): Promise<string> => {
    if (!featured) throw new UserError("Instagram fetches the video from the #featured post, and posting to #featured failed.", "Fix that (see the #featured error) and Retry.");
    // A fresh fetch returns a freshly signed attachment URL (Discord's links expire after about a day).
    const attachment = (await featured.fetch(true)).attachments.find((a) => a.contentType?.startsWith("video/") ?? a.name.endsWith(".mp4"));
    if (!attachment) throw new UserError("The #featured post has no video attached.", "Delete it and Retry; a new one will be posted.");
    return attachment.url;
  };
  const outcome = await publishReel(slug, { onProgress: (p, msg) => opts.onProgress?.(`${p.label}, ${msg}`), publicUrl });

  // Add the new links to the #featured post.
  if (featured && PUBLISHERS.some((p) => outcome.published[p.id])) {
    try {
      featured = await postOrUpdateFeatured(ctx, slug, outcome.published);
    } catch {
      // The post is up; only its links are missing.
    }
  }
  return { outcome, ...(featured ? { featuredUrl: featured.url } : {}), ...(featuredError !== undefined ? { featuredError } : {}) };
}
