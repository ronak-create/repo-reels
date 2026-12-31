import { Client, DiscordAPIError, Events, GatewayIntentBits, type Guild } from "discord.js";
import { env } from "../lib/env.js";
import { UserError } from "../lib/log.js";
import { assertDiscordConfig, discordConfig } from "./config.js";

const READY_TIMEOUT_MS = 30_000;

export interface DiscordContext {
  client: Client<true>;
  guild: Guild;
}

/**
 * Log in as the bot and fetch the server. The caller owns the connection (see
 * `withDiscord` for one-off tasks; the bot keeps it open). The token is read from .env and is never
 * logged or included in errors.
 */
export async function connectDiscord(): Promise<DiscordContext> {
  assertDiscordConfig();
  if (!env.discordToken) {
    throw new UserError("DISCORD_BOT_TOKEN is not set.", "Add DISCORD_BOT_TOKEN=<token> to .env (never to .env.example, which is committed).");
  }
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  try {
    const ready = new Promise<Client<true>>((resolve, reject) => {
      client.once(Events.ClientReady, resolve);
      setTimeout(() => reject(new UserError("Timed out connecting to Discord.", "Check your internet connection and try again.")), READY_TIMEOUT_MS).unref();
    });
    try {
      await client.login(env.discordToken);
    } catch (err) {
      const code = (err as { code?: string }).code;
      if (code === "TokenInvalid" || (err instanceof DiscordAPIError && err.status === 401)) {
        throw new UserError("Discord rejected DISCORD_BOT_TOKEN.", "Developer Portal → your app → Bot → Reset Token, then update DISCORD_BOT_TOKEN in .env.");
      }
      throw new UserError(`Could not log in to Discord: ${(err as Error).message}`);
    }
    const ready_ = await ready;

    try {
      return { client: ready_, guild: await ready_.guilds.fetch(discordConfig.guildId) };
    } catch {
      throw new UserError(
        `The bot (${ready_.user.tag}) is not in the server from org.config.json (${discordConfig.guildId}).`,
        `Invite it: https://discord.com/oauth2/authorize?client_id=${ready_.user.id}&scope=bot%20applications.commands`,
      );
    }
  } catch (err) {
    await client.destroy();
    throw err;
  }
}

/** Log in, run `fn`, and always shut down cleanly (also on Ctrl+C). */
export async function withDiscord<T>(fn: (ctx: DiscordContext) => Promise<T>): Promise<T> {
  let ctx: DiscordContext | null = null;
  const onSigint = () => {
    void (ctx?.client.destroy() ?? Promise.resolve()).finally(() => process.exit(130));
  };
  process.once("SIGINT", onSigint);
  try {
    ctx = await connectDiscord();
    return await fn(ctx);
  } finally {
    process.off("SIGINT", onSigint);
    await ctx?.client.destroy();
  }
}
