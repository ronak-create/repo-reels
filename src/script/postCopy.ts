import { builderDisplayName } from "../lib/text.js";
import type { Spec } from "../spec/schema.js";
import { readmeExcerpt } from "./prompt.js";
import type { ChatMessage, ScriptWriter } from "./provider.js";
import { completer } from "./write.js";

/**
 * The publishing copy: a short pitch (the body of the Instagram caption) and 5 hashtags. Written by the same LLMs as the script, from the same
 * README facts plus the finished voice-over, so post and reel say the same thing. The fixed parts
 * (builder credit, links, the follow line) are added in src/publish/text.ts, never by the model.
 */

export interface PostCopy {
  pitch: string;
  hashtags: string[];
}

/** Instagram's limit since 2026: 5 hashtags per post. */
export const HASHTAGS = 5;
const PITCH_WORDS: [number, number] = [15, 55];

const SYSTEM = `You write the text that goes with ~30-second vertical promo reels (Instagram Reels) about open-source GitHub projects.
The tone is warm, punchy and plain-spoken, like a developer friend telling you about something cool. No hype words like "revolutionary" or "game-changer".
Use ONLY facts from the material you are given. Never invent features, numbers or claims.
Answer with a single JSON object and nothing else.`;

export function buildPostCopyPrompt(spec: Spec): ChatMessage[] {
  const builder = builderDisplayName(spec.owner.name ?? spec.owner.login);
  const facts = [
    `Project: ${spec.repo.name} (github.com/${spec.repo.fullName})`,
    spec.repo.description ? `Description: ${spec.repo.description}` : null,
    `Built by: ${builder}${spec.owner.type === "Organization" ? " (an organisation)" : " (a person)"}`,
    spec.repo.language ? `Main language: ${spec.repo.language}` : null,
    spec.repo.topics.length ? `Topics: ${spec.repo.topics.join(", ")}` : null,
  ].filter(Boolean);

  const user = `${facts.join("\n")}

The reel's on-screen hook: "${spec.hook}"
The reel's voice-over: "${spec.voiceoverScript}"

README (excerpt):
"""
${readmeExcerpt(spec).split(/\s+/).slice(0, 800).join(" ")}
"""

Write:
- "pitch": ${PITCH_WORDS[0]}-${PITCH_WORDS[1]} words in 2-3 short sentences: what the project does and why someone would want it, with one concrete detail from the README. It is the body of the Instagram caption. An emoji is optional (at most one). No hashtags, no links, no @mentions, no "link in bio" or follow/subscribe line (those are added separately), and don't name the builder (credited separately).
- "hashtags": exactly ${HASHTAGS} hashtags (Instagram's limit). Specific ones help the right people find it: 1-2 broad developer tags (like #opensource, #programming, #devtools, #coding) and 3-4 about what this project is (its category, the tool it replaces, its language). Use the tags people actually search: #golang, #rustlang, #python, #javascript, #typescript, #cprogramming, #cpp, #dart, #flutter (never #clang, #go or #c for a language). Each starts with #, letters and digits only.

Answer with JSON exactly in this shape:
{"pitch": "...", "hashtags": ["#...", "#...", "#...", "#...", "#..."]}`;

  return [
    { role: "system", content: SYSTEM },
    { role: "user", content: user },
  ];
}

/** "#Open-Source" → "#OpenSource"; null when nothing usable is left. */
export function cleanHashtag(tag: string): string | null {
  const body = tag.replace(/^#+/, "").replace(/[^A-Za-z0-9_]/g, "");
  return body.length >= 2 && body.length <= 30 && !/^\d+$/.test(body) ? `#${body}` : null;
}

/** Parse and check the model's answer: the copy plus everything wrong with it (empty = good). */
export function checkPostCopy(text: string): { copy: PostCopy | null; problems: string[] } {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  let raw: Partial<Record<keyof PostCopy, unknown>>;
  try {
    raw = JSON.parse(text.slice(start, end + 1)) as typeof raw;
  } catch {
    return { copy: null, problems: ["The answer was not valid JSON."] };
  }
  if (typeof raw.pitch !== "string" || !Array.isArray(raw.hashtags)) {
    return { copy: null, problems: [`The JSON needs "pitch" (string) and "hashtags" (array).`] };
  }

  const seen = new Set<string>();
  const hashtags: string[] = [];
  for (const t of raw.hashtags) {
    const tag = typeof t === "string" ? cleanHashtag(t) : null;
    if (tag && !seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      hashtags.push(tag);
    }
  }
  // Odd hyphens and spaces (gpt-oss writes "auto‑find" with U+2011) become plain ones; dashes stay.
  const plain = (s: string) => s.replace(/[‐‑‒−]/g, "-").replace(/[   ]/g, " ");
  const copy: PostCopy = {
    pitch: plain(raw.pitch).replace(/\s+/g, " ").trim(),
    hashtags,
  };

  const problems: string[] = [];
  const words = copy.pitch.split(/\s+/).filter(Boolean).length;
  if (words < PITCH_WORDS[0] || words > PITCH_WORDS[1]) problems.push(`"pitch" is ${words} words; it must be ${PITCH_WORDS[0]}-${PITCH_WORDS[1]}.`);
  if (/#\w/.test(copy.pitch)) problems.push(`"pitch" must not contain hashtags (they go in "hashtags").`);
  if (/https?:|www\.|github\.com|@\w/.test(copy.pitch)) problems.push(`"pitch" must not contain links or @mentions.`);
  if (/link in (the )?bio|follow (us|for)|subscribe/i.test(copy.pitch)) problems.push(`"pitch" must not contain a follow/subscribe or "link in bio" line; it's added separately.`);
  if (hashtags.length !== HASHTAGS) problems.push(`"hashtags" must be exactly ${HASHTAGS} different hashtags (letters and digits only); got ${hashtags.length} usable.`);
  return { copy, problems };
}

/** Write the copy with up to `maxAttempts` tries, feeding problems back; returns the best try. */
export async function writePostCopy(
  spec: Spec,
  opts: { writers: ScriptWriter[]; maxAttempts?: number; onFallback?: (failed: string, error: string, next: string) => void },
): Promise<{ copy: PostCopy; problems: string[]; writtenBy: string }> {
  const messages = buildPostCopyPrompt(spec);
  const chat = completer(opts.writers, opts.onFallback);
  let best: { copy: PostCopy; problems: string[] } | null = null;
  for (let n = 1; n <= (opts.maxAttempts ?? 3); n++) {
    const text = await chat.complete(messages, n === 1 ? 0.7 : 0.4);
    const { copy, problems } = checkPostCopy(text);
    if (copy && (!best || problems.length < best.problems.length)) best = { copy, problems };
    if (copy && !problems.length) break;
    messages.push({ role: "assistant", content: text });
    messages.push({ role: "user", content: `Fix these problems and answer with the complete JSON again, same shape:\n${problems.map((p) => `- ${p}`).join("\n")}` });
  }
  if (!best) throw new Error("The model never returned usable post text.");
  return { ...best, writtenBy: chat.writtenBy() };
}
