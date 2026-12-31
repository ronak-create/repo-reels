import { UserError } from "../lib/log.js";
import type { ChatMessage, ScriptWriterProvider } from "./provider.js";

/** Worth retrying after a pause: rate limits and the "model overloaded" errors free tiers hand out. */
const RETRYABLE = new Set([429, 500, 502, 503, 504]);

/**
 * Groq and Gemini both serve an OpenAI-compatible chat API, so one client covers both; each
 * preset only differs in base URL, key and default model.
 */
export function openAICompatibleProvider(cfg: { id: string; label: string; baseUrl: string; keyName: string; key: () => string | undefined; defaultModel: string; keyUrl: string }): ScriptWriterProvider {
  const headers = () => ({ Authorization: `Bearer ${cfg.key()}`, "Content-Type": "application/json" });
  let checkedModel: string | null = null;

  return {
    id: cfg.id,
    defaultModel: cfg.defaultModel,
    available: () => Boolean(cfg.key()),

    async ensureReady(model) {
      if (!cfg.key()) throw new UserError(`${cfg.label} needs ${cfg.keyName} in .env.`, `Create a free key at ${cfg.keyUrl}, then add ${cfg.keyName}=... to .env`);
      if (checkedModel === model) return;
      const res = await fetch(`${cfg.baseUrl}/models`, { headers: headers(), signal: AbortSignal.timeout(20_000) });
      if (res.status === 401 || res.status === 403) throw new UserError(`${cfg.label} rejected ${cfg.keyName} (HTTP ${res.status}).`, `Check the key in .env (${cfg.keyUrl}).`);
      if (res.ok) {
        const body = (await res.json()) as { data?: Array<{ id: string }> };
        // Gemini lists ids as "models/<id>" but takes the bare id in requests.
        const ids = (body.data ?? []).map((m) => m.id.replace(/^models\//, ""));
        if (ids.length && !ids.includes(model)) {
          throw new UserError(`${cfg.label} has no model "${model}".`, `Set SCRIPT_MODEL in .env (or pass --model) to one of:\n  ${ids.join("\n  ")}`);
        }
      }
      checkedModel = model;
    },

    async completeJson({ model, messages, temperature }: { model: string; messages: ChatMessage[]; temperature: number }) {
      // Reasoning models (gpt-oss, Gemini) spend part of max_tokens thinking before the JSON; keep
      // that short and leave room, or the answer comes back empty.
      const reasoning = /gpt-oss|gemini/.test(model) ? { reasoning_effort: "low" } : {};
      const body = JSON.stringify({ model, messages, temperature, max_tokens: 4096, ...reasoning, response_format: { type: "json_object" } });
      for (let attempt = 0; ; attempt++) {
        const res = await fetch(`${cfg.baseUrl}/chat/completions`, { method: "POST", headers: headers(), body, signal: AbortSignal.timeout(90_000) });
        // Free tiers rate-limit and get overloaded: wait as told (or a few seconds) and try again.
        if (RETRYABLE.has(res.status) && attempt < 3) {
          const wait = Math.min(60, Number(res.headers.get("retry-after")) || 5 * (attempt + 1));
          await new Promise((r) => setTimeout(r, wait * 1000));
          continue;
        }
        if (!res.ok) {
          const text = (await res.text()).slice(0, 400);
          throw new UserError(`${cfg.label} request failed (HTTP ${res.status}).`, text);
        }
        const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const content = json.choices?.[0]?.message?.content;
        if (!content) throw new UserError(`${cfg.label} returned an empty answer.`);
        return content;
      }
    },
  };
}
