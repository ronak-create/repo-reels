import Anthropic from "@anthropic-ai/sdk";
import { env } from "../lib/env.js";
import { UserError } from "../lib/log.js";
import type { ScriptWriterProvider } from "./provider.js";

/**
 * Claude as the script writer (optional, paid). Used when ANTHROPIC_API_KEY is in .env, or with
 * SCRIPT_PROVIDER=claude and an `ant auth login` sign-in. SCRIPT_MODEL picks another Claude model.
 */

const DEFAULT_MODEL = "claude-opus-5-6";
/** Models that take `effort` and re-run a declined request on a fallback model by themselves. */
const WITH_FALLBACKS = /^claude-(opus-5|sonnet-5-[56]$|fable-5-[12]$)/;

let client: Anthropic | undefined;
/** Credentials are resolved by the SDK: the key from .env, or the signed-in profile. */
const api = (): Anthropic => (client ??= new Anthropic());

/** A readable error. "HTTP 429/5xx", "quota" and "could not reach" tell `reel batch` to stop and retry later. */
function explain(err: unknown, model: string): unknown {
  if (err instanceof Anthropic.AuthenticationError) return new UserError("Claude rejected the sign-in (HTTP 401).", "Check ANTHROPIC_API_KEY in .env, or run: ant auth login");
  if (err instanceof Anthropic.NotFoundError) return new UserError(`Claude has no model "${model}" (HTTP 404).`, "Fix SCRIPT_MODEL in .env (or --model).");
  if (err instanceof Anthropic.APIConnectionError) return new UserError(`Claude could not reach the API: ${err.message}`);
  if (err instanceof Anthropic.APIError) {
    const quota = /credit balance/i.test(err.message) ? " Out of API credit (quota)." : "";
    return new UserError(`Claude request failed (HTTP ${err.status}).${quota}`, err.message.slice(0, 400));
  }
  return err;
}

export const claudeProvider: ScriptWriterProvider = {
  id: "claude",
  defaultModel: DEFAULT_MODEL,
  available: () => Boolean(env.anthropicKey) || env.scriptProvider === "claude",

  async ensureReady(model) {
    try {
      await api().models.retrieve(model);
    } catch (err) {
      throw explain(err, model);
    }
  },

  // The chain's temperature is ignored: current Claude models don't take sampling settings.
  async completeJson({ model, messages }) {
    const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const turns = messages.flatMap((m) => (m.role === "system" ? [] : [{ role: m.role, content: m.content }]));
    const modern = WITH_FALLBACKS.test(model);
    let res;
    try {
      res = await api().beta.messages.create({
        model,
        max_tokens: 16000,
        system,
        messages: turns,
        ...(modern ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const, output_config: { effort: "medium" as const } } : {}),
      });
    } catch (err) {
      throw explain(err, model);
    }
    if (res.stop_reason === "refusal") throw new UserError("Claude declined to write this one.");
    if (res.stop_reason === "max_tokens") throw new UserError("Claude's answer was cut off (max_tokens).");
    const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
    if (!text) throw new UserError("Claude returned an empty answer.");
    return text;
  },
};
