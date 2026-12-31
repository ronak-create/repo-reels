/**
 * An LLM backend that writes reel scripts. To add one: implement this interface in
 * src/script/<name>.ts and register it in src/script/registry.ts (see README "Script writing").
 */
export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ScriptWriterProvider {
  /** Stable id, used in SCRIPT_PROVIDER and `--provider`. */
  readonly id: string;
  readonly defaultModel: string;
  /** True when its API key is configured. */
  available(): boolean;
  /** Throws a UserError explaining what's missing (API key, unknown model, …). */
  ensureReady(model: string): Promise<void>;
  /** One chat completion that must answer with a JSON object; returns the raw text. */
  completeJson(req: { model: string; messages: ChatMessage[]; temperature: number }): Promise<string>;
}

/** A provider with the model to use on it. */
export interface ScriptWriter {
  provider: ScriptWriterProvider;
  model: string;
}
