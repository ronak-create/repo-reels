import { EmbedBuilder } from "discord.js";
import { log, UserError } from "../lib/log.js";
import type { DiscordContext } from "./client.js";
import { discordConfig } from "./config.js";
import { P, resolveChannels } from "./permissions.js";

/**
 * Failures go to #mod-log, not only the console: the requester's private reply can't be edited
 * after 15 minutes, and handler crashes or a bot that stopped mid-reel have no other place to show.
 */

export interface Failure {
  /** What was being done: "/reel", "remake", "approve", "bot", ... */
  what: string;
  repo?: string | undefined;
  /** The pipeline stage that failed, when known. */
  stage?: string | undefined;
  /** Discord username of whoever asked. */
  by?: string | undefined;
  error: unknown;
}

/** The message a person should read: UserError text + hint, otherwise the error message. */
export function errorText(err: unknown): string {
  if (err instanceof UserError) return `${err.message}${err.hint ? `\n${err.hint}` : ""}`;
  return err instanceof Error ? err.message : String(err);
}

/** Message plus a few stack frames for unexpected errors (UserErrors are already readable). */
export function failureBody(err: unknown): string {
  const text = errorText(err);
  if (err instanceof UserError || !(err instanceof Error) || !err.stack) return text;
  const frames = err.stack
    .split("\n")
    .filter((l) => l.trim().startsWith("at "))
    .slice(0, 5)
    .map((l) => l.trim());
  return frames.length ? `${text}\n${frames.join("\n")}` : text;
}

const NEED = [{ key: "modLog" as const, perms: [P.view, P.send, P.embed], purpose: "report failures" }];

/** Startup check, so a missing permission shows now instead of when the first failure can't be posted. */
export async function checkModLog(ctx: DiscordContext): Promise<boolean> {
  try {
    await resolveChannels(ctx.guild, NEED);
    return true;
  } catch (err) {
    log.warn(`failures will only show in the console: ${errorText(err)}`);
    return false;
  }
}

/** Post a failure to #mod-log. Never throws; returns the post's URL when it worked. */
export async function reportFailure(ctx: DiscordContext, f: Failure): Promise<string | undefined> {
  try {
    const channel = (await resolveChannels(ctx.guild, NEED)).get("modLog")!;
    if (!channel.isTextBased() || !("send" in channel)) return undefined;
    const fields = [
      f.stage && { name: "Stage", value: f.stage, inline: true },
      f.by && { name: "Requested by", value: f.by, inline: true },
    ].filter((x): x is { name: string; value: string; inline: boolean } => Boolean(x));
    const embed = new EmbedBuilder()
      .setColor(discordConfig.colors.accent)
      .setAuthor({ name: "⚠️ Something failed" })
      .setTitle(`${f.what}${f.repo ? `: ${f.repo}` : ""}`.slice(0, 256))
      .setDescription(`\`\`\`\n${failureBody(f.error).replaceAll("```", "'''").slice(0, 3900)}\n\`\`\``)
      .addFields(...fields)
      .setTimestamp();
    const message = await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    return message.url;
  } catch (err) {
    log.warn(`couldn't report the failure to #mod-log: ${errorText(err)}`);
    return undefined;
  }
}
