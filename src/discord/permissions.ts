import { DiscordAPIError, PermissionFlagsBits, type Guild, type GuildBasedChannel } from "discord.js";
import { UserError } from "../lib/log.js";
import { discordConfig, type ChannelKey } from "./config.js";

export interface Perm {
  flag: bigint;
  /** Name exactly as shown in Discord's role/channel permission UI. */
  label: string;
}

export const P = {
  view: { flag: PermissionFlagsBits.ViewChannel, label: "View Channel" },
  send: { flag: PermissionFlagsBits.SendMessages, label: "Send Messages" },
  embed: { flag: PermissionFlagsBits.EmbedLinks, label: "Embed Links" },
  attach: { flag: PermissionFlagsBits.AttachFiles, label: "Attach Files" },
  history: { flag: PermissionFlagsBits.ReadMessageHistory, label: "Read Message History" },
  pin: { flag: PermissionFlagsBits.PinMessages, label: "Pin Messages" },
} satisfies Record<string, Perm>;

export interface ChannelNeed {
  key: ChannelKey;
  perms: Perm[];
  /** Why the bot needs these, for the error message. */
  purpose: string;
}

/**
 * Fetch the channels a command needs and verify the bot's effective permissions in each.
 * Reports every problem at once, with where to fix it, instead of failing on the first API call.
 */
export async function resolveChannels(guild: Guild, needs: ChannelNeed[]): Promise<Map<ChannelKey, GuildBasedChannel>> {
  const me = await guild.members.fetchMe();
  const role = me.roles.botRole?.name ?? me.roles.highest.name;
  const problems: string[] = [];
  const out = new Map<ChannelKey, GuildBasedChannel>();

  for (const need of needs) {
    const id = discordConfig.channels[need.key];
    let channel: GuildBasedChannel | null = null;
    try {
      channel = await guild.channels.fetch(id);
    } catch (err) {
      if (!(err instanceof DiscordAPIError && (err.code === 50001 || err.code === 10003))) throw err;
    }
    if (!channel) {
      problems.push(
        `• ${need.key} (${id}): the bot can't see this channel (${need.purpose}).\n` +
          `    Fix: right-click the channel → Edit Channel → Permissions → add the "${role}" role → allow View Channel. ` +
          `If the channel was deleted, update its ID in org.config.json.`,
      );
      continue;
    }
    const perms = channel.permissionsFor(me);
    const missing = need.perms.filter((p) => !perms.has(p.flag));
    if (missing.length) {
      const names = missing.map((m) => m.label).join(", ");
      problems.push(
        `• #${channel.name}: missing ${names} (${need.purpose}).\n` +
          `    Fix: right-click #${channel.name} → Edit Channel → Permissions → "${role}" role → allow ${names}.\n` +
          `    Or server-wide: Server Settings → Roles → "${role}" → enable ${names} (a channel override set to ✗ still wins).`,
      );
      continue;
    }
    out.set(need.key, channel);
  }

  if (problems.length) {
    throw new UserError(`The bot is missing permissions:\n${problems.join("\n")}`, "Re-run the command after fixing; nothing was posted.");
  }
  return out;
}

/** Turn a permission error from a Discord API call into a readable message. */
export function explainApiError(err: unknown, action: string): never {
  if (err instanceof DiscordAPIError) {
    if (err.code === 50013) throw new UserError(`Discord refused to ${action}: Missing Permissions.`, "Run the command again; the pre-flight check will say which permission is missing.");
    if (err.code === 50001) throw new UserError(`Discord refused to ${action}: Missing Access (the bot can't see that channel).`);
    if (err.code === 30003) throw new UserError(`Can't ${action}: the channel already has the maximum of 50 pinned messages.`, "Unpin an old message and re-run.");
    if (err.code === 40005) throw new UserError(`Can't ${action}: the file is too large for this server's upload limit.`);
    throw new UserError(`Discord API error while trying to ${action}: ${err.message} (code ${err.code}).`);
  }
  throw err;
}
