/** The Discord server used for reviewing reels. IDs come from org.config.json; the bot token lives in .env only. */
import org from "../../org.config.json";
import { brand } from "../config/brand.js";
import { UserError } from "../lib/log.js";

const int = (hex: string) => Number.parseInt(hex.slice(1), 16);

export const discordConfig = {
  guildId: org.discord.serverId as string,
  channels: {
    reviewQueue: org.discord.reviewChannelId as string,
    featured: org.discord.featuredChannelId as string,
    modLog: org.discord.modLogChannelId as string,
  },
  colors: {
    accent: int(brand.colors.accent),
    green: int(brand.colors.green),
  },
} as const;

export type ChannelKey = keyof typeof discordConfig.channels;

/** Fails early, with the fix, when the server or a channel hasn't been filled in. */
export function assertDiscordConfig(): void {
  const missing = [
    ...(discordConfig.guildId ? [] : ["discord.serverId"]),
    ...(discordConfig.channels.reviewQueue ? [] : ["discord.reviewChannelId"]),
    ...(discordConfig.channels.featured ? [] : ["discord.featuredChannelId"]),
    ...(discordConfig.channels.modLog ? [] : ["discord.modLogChannelId"]),
  ];
  if (missing.length) throw new UserError(`org.config.json is missing: ${missing.join(", ")}.`, "See README → Discord.");
}
