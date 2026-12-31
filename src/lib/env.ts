import path from "node:path";
import { config } from "dotenv";
import { ROOT } from "./paths.js";

config({ path: path.join(ROOT, ".env"), quiet: true });

function opt(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v ? v : undefined;
}

export const env = {
  githubToken: opt("GITHUB_TOKEN"),
  elevenLabsKey: opt("ELEVENLABS_API_KEY"),
  /** Secret: never log, print or commit. */
  discordToken: opt("DISCORD_BOT_TOKEN"),
  /** Script writing: Claude (paid, optional) and free-tier hosted LLMs. Secrets. */
  anthropicKey: opt("ANTHROPIC_API_KEY"),
  groqKey: opt("GROQ_API_KEY"),
  geminiKey: opt("GEMINI_API_KEY"),
  /** Optional overrides: "claude" | "groq" | "gemini" to try first, and a model id for that provider. */
  scriptProvider: opt("SCRIPT_PROVIDER"),
  scriptModel: opt("SCRIPT_MODEL"),
  /** Instagram: long-lived user token from the Meta app dashboard. Secret. */
  instagramToken: opt("INSTAGRAM_ACCESS_TOKEN"),
};
