import { builderDisplayName } from "../lib/text.js";
import type { Spec } from "../spec/schema.js";
import { gagMenu } from "../humor/gags.js";
import { buildScriptPrompt, type HumorOptions } from "./prompt.js";
import type { ChatMessage, ScriptWriter } from "./provider.js";
import { audioProblems, checkDraft, mergedPronunciations, parseDraft, type DraftScript, type ListenResult } from "./validate.js";

export interface ScriptResult {
  draft: DraftScript;
  /** Checks the best draft still fails (empty = all good). */
  problems: string[];
  attempts: number;
  /** "provider/model" that wrote the final draft. */
  writtenBy: string;
  /** How the best draft sounded, when it was listened to. */
  heard?: ListenResult;
}

const label = (w: ScriptWriter) => `${w.provider.id}: ${w.model}`;

/**
 * Chat completions over `writers` in order: when one fails (missing key, retired model, outage),
 * the same conversation carries on with the next. Shared by the script and the post-copy writers.
 */
export function completer(writers: ScriptWriter[], onFallback?: (failed: string, error: string, next: string) => void) {
  let current = 0;
  const ready = new Set<number>();
  return {
    async complete(messages: ChatMessage[], temperature: number): Promise<string> {
      for (;;) {
        const w = writers[current];
        if (!w) throw new Error("No script writers configured.");
        try {
          if (!ready.has(current)) {
            await w.provider.ensureReady(w.model);
            ready.add(current);
          }
          return await w.provider.completeJson({ model: w.model, messages, temperature });
        } catch (err) {
          const next = writers[current + 1];
          if (!next) throw err;
          onFallback?.(label(w), err instanceof Error ? err.message : String(err), label(next));
          current++;
        }
      }
    },
    /** "provider: model" that answered last. */
    writtenBy: () => label(writers[current]!),
  };
}

interface Candidate {
  draft: DraftScript;
  problems: string[];
  /** How many of `problems` are text-check failures (render would flag these too). */
  textProblems: number;
  heard?: ListenResult;
}

/**
 * Text-check failures matter most (they break sync); then audio problems; then the shorter voice.
 * So a draft that is 0.4s over passes a draft that was never good enough to listen to.
 */
function better(a: Candidate, b: Candidate): boolean {
  if (a.textProblems !== b.textProblems) return a.textProblems < b.textProblems;
  if (a.problems.length !== b.problems.length) return a.problems.length < b.problems.length;
  return (a.heard?.durationSec ?? Infinity) < (b.heard?.durationSec ?? Infinity);
}

/**
 * Ask the model for a script, check it, and on failure send the exact problems back for another
 * try (the conversation is kept, so it revises rather than starts over). Returns the draft with
 * the fewest problems. `writers` are tried in order: when one fails (missing key, retired model,
 * outage), the same conversation carries on with the next.
 */
export async function writeScript(
  spec: Spec,
  opts: {
    writers: ScriptWriter[];
    maxAttempts?: number;
    /** A reviewer's Remake note: what to change from the current script. */
    feedback?: string | undefined;
    /** The funny style to write in and today's joke material (omit: the classic straight pitch). */
    humor?: HumorOptions | undefined;
    /** Speaks a draft that passes the text checks; its length and mishears count as problems too. */
    listen?: ((d: DraftScript) => Promise<ListenResult>) | undefined;
    /** Drops suggested pronunciations the voice doesn't need (runs before `listen`). */
    vetPronunciations?: ((p: Record<string, string>) => Promise<{ kept: Record<string, string>; dropped: string[] }>) | undefined;
    onPronunciationsDropped?: (dropped: Array<[string, string]>) => void;
    onAttempt?: (n: number, problems: string[], heard?: ListenResult) => void;
    onFallback?: (failed: string, error: string, next: string) => void;
    onListenError?: (error: string) => void;
  },
): Promise<ScriptResult> {
  const maxAttempts = opts.maxAttempts ?? (opts.listen ? 4 : 3);
  const builderNames = [builderDisplayName(spec.owner.name ?? spec.owner.login), spec.owner.login];
  // One menu for the whole conversation, so retries are checked against what the prompt offered.
  const humor = opts.humor && opts.humor.style !== "straight" ? { ...opts.humor, menu: opts.humor.menu ?? gagMenu(opts.humor.style, opts.humor.material, (opts.humor.recent ?? []).map((r) => r.gags)) } : opts.humor;
  const messages: ChatMessage[] = buildScriptPrompt(spec, { feedback: opts.feedback, humor });
  const style = humor ? { style: humor.style, material: humor.material, menu: humor.menu, recent: humor.recent } : undefined;
  let best: Candidate | null = null;
  let attempts = 0;
  let listen = opts.listen;
  let vet = opts.vetPronunciations;
  const chat = completer(opts.writers, opts.onFallback);

  for (let n = 1; n <= maxAttempts; n++) {
    attempts = n;
    const text = await chat.complete(messages, n === 1 ? 0.7 : 0.4);
    let parsed = parseDraft(text);
    const problems = typeof parsed === "string" ? [parsed] : checkDraft(parsed, { builderNames, style, projectName: spec.repo.name });
    const textProblems = problems.length;
    let heard: ListenResult | undefined;
    if (typeof parsed !== "string" && problems.length === 0 && listen) {
      try {
        const suggested = mergedPronunciations(parsed, undefined);
        if (vet && Object.keys(suggested).length) {
          const { kept, dropped } = await vet(suggested);
          if (dropped.length) opts.onPronunciationsDropped?.(dropped.map((w) => [w, suggested[w]!]));
          parsed = { ...parsed, pronunciations: kept };
        }
        heard = await listen(parsed);
        problems.push(...audioProblems(heard, parsed, opts.humor?.style));
      } catch (err) {
        // Text checks still stand on their own; render will report what it hears.
        opts.onListenError?.(err instanceof Error ? err.message : String(err));
        listen = undefined;
        vet = undefined;
      }
    }
    opts.onAttempt?.(n, problems, heard);
    if (typeof parsed !== "string") {
      const candidate = { draft: parsed, problems, textProblems, ...(heard ? { heard } : {}) };
      if (!best || better(candidate, best)) best = candidate;
    }
    if (typeof parsed !== "string" && problems.length === 0) break;
    messages.push({ role: "assistant", content: text });
    messages.push({ role: "user", content: `Fix these problems and answer with the complete JSON again, same shape:\n${problems.map((p) => `- ${p}`).join("\n")}` });
  }
  if (!best) throw new Error(`The model never returned a usable script in ${maxAttempts} attempts.`);
  // A draft that never passed the text checks was never vetted; do it now so it's saved clean.
  if (!best.heard && vet) {
    const suggested = mergedPronunciations(best.draft, undefined);
    if (Object.keys(suggested).length) {
      try {
        const { kept, dropped } = await vet(suggested);
        if (dropped.length) opts.onPronunciationsDropped?.(dropped.map((w) => [w, suggested[w]!]));
        best = { ...best, draft: { ...best.draft, pronunciations: kept } };
      } catch (err) {
        opts.onListenError?.(err instanceof Error ? err.message : String(err));
      }
    }
  }
  return { ...best, attempts, writtenBy: chat.writtenBy() };
}
