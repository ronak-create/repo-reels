import { env } from "../lib/env.js";
import { UserError } from "../lib/log.js";
import { claudeProvider } from "./claude.js";
import { openAICompatibleProvider } from "./openaiCompatible.js";
import type { ScriptWriter, ScriptWriterProvider } from "./provider.js";

/** All script-writing providers by id, in order of preference when several keys are set. */
const providers: ScriptWriterProvider[] = [
  claudeProvider,
  openAICompatibleProvider({
    id: "groq",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    keyName: "GROQ_API_KEY",
    key: () => env.groqKey,
    // Free tier: ~30 requests/min, ~1,000/day.
    defaultModel: "openai/gpt-oss-120b",
    keyUrl: "https://console.groq.com/keys",
  }),
  openAICompatibleProvider({
    id: "gemini",
    label: "Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyName: "GEMINI_API_KEY",
    key: () => env.geminiKey,
    // Free tier, often "high demand" (503, retried). The alias tracks the current Flash model, so it
    // can't be retired under us.
    defaultModel: "gemini-flash-latest",
    keyUrl: "https://aistudio.google.com/apikey",
  }),
];

const NO_KEY = new UserError(
  "No script-writing API key found.",
  "Add a free GROQ_API_KEY (https://console.groq.com/keys) and/or GEMINI_API_KEY (https://aistudio.google.com/apikey), or a paid ANTHROPIC_API_KEY, to .env.",
);

function byId(id: string): ScriptWriterProvider {
  const p = providers.find((x) => x.id === id);
  if (!p) throw new UserError(`Unknown script provider "${id}".`, `Available: ${providers.map((x) => x.id).join(", ")}`);
  return p;
}

/**
 * The providers to try, in order: a request that fails on one (outage, rate limit, retired model)
 * moves on to the next. `only` (from --provider) pins a single provider with no fallback;
 * otherwise SCRIPT_PROVIDER goes first, then every other provider with a key. `model` (from
 * --model or SCRIPT_MODEL) applies to the first provider only.
 */
export function getScriptWriters(opts: { only?: string; model?: string } = {}): ScriptWriter[] {
  const model = opts.model ?? env.scriptModel;
  if (opts.only) {
    const p = byId(opts.only);
    return [{ provider: p, model: model ?? p.defaultModel }];
  }
  const first = env.scriptProvider ? byId(env.scriptProvider) : undefined;
  const chain = [...(first ? [first] : []), ...providers.filter((p) => p !== first && p.available())];
  if (!chain.length) throw NO_KEY;
  const writers = chain.map((p, i) => ({ provider: p, model: i === 0 && model ? model : p.defaultModel }));
  // Last resort: Flash Lite is a weaker writer, but it often still answers while Flash is "in high
  // demand" and Groq's daily tokens are spent.
  const gemini = chain.find((p) => p.id === "gemini");
  if (gemini && !writers.some((w) => w.model === GEMINI_LITE)) writers.push({ provider: gemini, model: GEMINI_LITE });
  return writers;
}

const GEMINI_LITE = "gemini-flash-lite-latest";
