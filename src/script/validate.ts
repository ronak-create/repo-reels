import { normalizeWord, similarity } from "../captions/align.js";
import { checkGags, parseGags, type GagMenu } from "../humor/gags.js";
import type { HumorMaterial } from "../humor/sources.js";
import { repeatProblems, type RecentReel } from "../humor/styles.js";
import { keywords, stem } from "../lib/text.js";
import { wordCount, type Gag } from "../spec/schema.js";

export type PartId = "hook" | "features" | "what" | "builder" | "cta";
export const PART_IDS: PartId[] = ["hook", "features", "what", "builder", "cta"];

/** Word ranges per part (README "Writing the script"). */
export const PART_WORDS: Record<PartId, [number, number]> = { hook: [8, 12], features: [25, 35], what: [15, 20], builder: [8, 12], cta: [3, 6] };
/**
 * A funny style (src/humor/styles.ts) needs room for the joke: a longer hook (setup + turn) and a
 * cta that can call back to it, paid for by the features and "what" parts. The total stays the same.
 */
export const STYLED_PART_WORDS: Record<PartId, [number, number]> = { hook: [8, 16], features: [20, 30], what: [12, 18], builder: [7, 12], cta: [3, 10] };
export const partWords = (style: string | undefined): Record<PartId, [number, number]> => (style && style !== "straight" ? STYLED_PART_WORDS : PART_WORDS);
/** Total words. Kokoro at 1.1x says ~2.3 words/s, so 72 words is about MAX_VOICE_SEC. */
export const TOTAL_WORDS: [number, number] = [60, 72];
/** Models count words loosely; a part this close to its range is fine. */
const PART_SLACK = 2;
/** Hook + features should end near the demo cut (53% of the voice-over); a joke hook may run a little longer. */
const MAX_FRONT_SHARE = 0.56;
const STYLED_MAX_FRONT_SHARE = 0.6;
/** Longest voice-over, in seconds. The reel adds ~1.5s (end card), so this keeps reels under ~32.5s. */
export const MAX_VOICE_SEC = 31;
/** "Question? Answer." pairs read well but each adds a pause: fzf's four ran 63 words to 33s. */
const MAX_QUESTIONS = 2;
const questionCount = (d: DraftScript) => (joinScript(d).match(/\?/g) ?? []).length;
/** A heard word this close to the spoken one is a whisper spelling variant, not a mispronunciation. */
const SAME_WORD = 0.75;

export interface DraftScript {
  hook: string;
  captionBeats: string[];
  script: Record<PartId, string>;
  pronunciations: Record<string, string>;
  /** Joke visuals (funny styles only). */
  gags?: Gag[];
  /** Gags the model wrote in the wrong shape, as problems to send back. */
  invalidGags?: string[];
}

/** Which style the draft is written in, and the material its jokes may use. */
export interface StyleContext {
  style: string;
  material: HumorMaterial | null;
  /** The gag types, templates and motions this reel may use. */
  menu?: GagMenu | undefined;
  /** Recent reels whose jokes and emoji must not be repeated. */
  recent?: RecentReel[] | undefined;
}

/** What the draft sounded like: the synthesized voice-over and what whisper heard in it. */
export interface ListenResult {
  durationSec: number;
  mishears: Array<{ word: string; heardAs: string }>;
}

/** Whisper heard something else entirely (not just its own spelling of the same sound, like "Jason" for "JSON"). */
/** Whisper writes spoken numbers as digits ("ten" → "10", "twenty second" → "20-second"), so they never match word for word. */
const NUMBER_WORD = /^(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|percent)$/;

function isRealMishear(m: { word: string; heardAs: string }): boolean {
  if (NUMBER_WORD.test(normalizeWord(m.word))) return false;
  if (m.heardAs === "(missing)") return true;
  const [a, b] = [normalizeWord(m.word), normalizeWord(m.heardAs)];
  // Whisper often hears a word with an ending glued on from the next one: "fix lives" → "fixed".
  if (a.length >= 3 && b.startsWith(a) && b.length - a.length <= 3) return false;
  return similarity(a, b) < SAME_WORD && similarity(soundKey(a), soundKey(b)) < SAME_SOUND;
}

/** Sound keys are coarse, so they must match more closely ("lazygit" / "laserjet" scores 0.75). */
const SAME_SOUND = 0.85;

/**
 * Rough sound of a word, so homophones compare equal ("Fish" / "phish", "Choi" / "Choy"): common
 * spelling swaps, no doubled letters, and every run of vowels as one "a". Vowels stay as
 * placeholders: "stdin" and Kokoro's "asteedin" must still differ.
 */
function soundKey(w: string): string {
  const s = w
    .replace(/ph/g, "f")
    .replace(/ck/g, "k")
    .replace(/q/g, "k")
    .replace(/c(?=[eiy])/g, "s")
    .replace(/c/g, "k")
    .replace(/x/g, "ks")
    .replace(/z/g, "s")
    .replace(/(.)\1+/g, "$1");
  return s.replace(/[aeiouy]+/g, "a");
}

/**
 * A test sentence that says each word on its own: "First, JSON. Next, stdin. Done." Spoken with
 * no pronunciations, it shows which words the voice already gets right.
 */
export function pronunciationProbe(words: string[]): string {
  const lead = ["First", "Next", "Then", "Also", "Plus", "And"];
  return `${words.map((w, i) => `${lead[i % lead.length]}, ${w}.`).join(" ")} Done.`;
}

/** The probe words the voice got wrong, judged from that probe's mishears. */
export function wordsSaidWrong(words: string[], probeMishears: Array<{ word: string; heardAs: string }>): Set<string> {
  const wrong = new Set(probeMishears.filter(isRealMishear).map((m) => normalizeWord(m.word)));
  return new Set(words.filter((w) => wrong.has(normalizeWord(w))));
}

/** Problems only audible once the script is spoken: too long, or words the voice gets wrong. */
export function audioProblems(heard: ListenResult, d: DraftScript, style?: string): string[] {
  const problems: string[] = [];
  if (heard.durationSec > MAX_VOICE_SEC) {
    const words = wordCount(joinScript(d));
    const target = Math.max(TOTAL_WORDS[0], words - Math.ceil(words * (1 - MAX_VOICE_SEC / heard.durationSec)) - 2);
    const pw = partWords(style);
    const counts = PART_IDS.map((id) => `${id} ${wordCount(d.script[id])} (${pw[id][0]}-${pw[id][1]})`).join(", ");
    const pauses = questionCount(d) ? ` Each "Question? Answer." pair adds a pause, so turn ${target === TOTAL_WORDS[0] ? "every question" : "one of those"} into a plain statement first.` : "";
    const cut = target < words ? `Bring the total from ${words} to about ${target} words, keeping every part inside its range (now: ${counts}): trim the parts with the most room.` : `It is already at the minimum of ${TOTAL_WORDS[0]} words, so use shorter, simpler words and fewer pauses.`;
    problems.push(`Spoken aloud, the voice-over runs ${heard.durationSec.toFixed(1)} seconds; it must stay under ${MAX_VOICE_SEC}. ${cut}${pauses}`);
  }
  for (const m of heard.mishears) {
    if (!normalizeWord(m.word)) problems.push(`The script has a lone symbol "${m.word}" that the voice skips; use plain words instead.`);
    else if (isRealMishear(m)) {
      const heardAs = m.heardAs === "(missing)" ? "it was not heard at all" : `it was heard as "${m.heardAs}"`;
      problems.push(`The voice says "${m.word.replace(/[.,!?]+$/, "")}" so unclearly that ${heardAs}. Reword it in plain spoken English, or add a "pronunciations" entry for it.`);
    }
  }
  return problems;
}

/**
 * Models like gpt-oss write typographic punctuation (non-breaking hyphens in "cross‑platform",
 * curly quotes, en/em dashes). Plain ASCII keeps TTS, whisper alignment and caption fonts happy.
 */
export function asciiPunctuation(s: string): string {
  return s
    .replace(/[‐‑‒−]/g, "-")
    .replace(/\s*[–—]\s*/g, ", ")
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”‟″]/g, '"')
    .replace(/…/g, "...")
    .replace(/[   ]/g, " ");
}

/** Parse the model's answer (tolerating code fences or text around the JSON). Returns an error string if it isn't usable. */
export function parseDraft(text: string): DraftScript | string {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return "The answer was not a JSON object.";
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    return "The answer was not valid JSON.";
  }
  const o = raw as Partial<{ hook: unknown; captionBeats: unknown; script: Record<string, unknown>; pronunciations: unknown; gags: unknown }>;
  if (typeof o.hook !== "string") return `"hook" is missing.`;
  if (!Array.isArray(o.captionBeats) || !o.captionBeats.every((b) => typeof b === "string")) return `"captionBeats" must be an array of strings.`;
  if (!o.script || typeof o.script !== "object") return `"script" is missing.`;
  const script = {} as Record<PartId, string>;
  for (const id of PART_IDS) {
    const v = o.script[id];
    if (typeof v !== "string" || !v.trim()) return `"script.${id}" is missing.`;
    script[id] = asciiPunctuation(v).trim().replace(/\s+/g, " ");
  }
  const pron: Record<string, string> = {};
  if (o.pronunciations && typeof o.pronunciations === "object") {
    for (const [k, v] of Object.entries(o.pronunciations as Record<string, unknown>)) if (typeof v === "string" && k.trim() && v.trim() && k !== v) pron[asciiPunctuation(k).trim()] = asciiPunctuation(v).trim();
  }
  const { gags, problems: invalidGags } = parseGags(o.gags);
  return {
    hook: asciiPunctuation(o.hook).trim(),
    captionBeats: (o.captionBeats as string[]).map((b) => asciiPunctuation(b).trim()).filter(Boolean),
    script,
    pronunciations: pron,
    ...(o.gags !== undefined ? { gags, invalidGags } : {}),
  };
}

export function joinScript(d: DraftScript): string {
  return PART_IDS.map((id) => d.script[id]).join(" ");
}

/** The pronunciations to save: the draft's, for words the script actually says; hand-written entries win. */
export function mergedPronunciations(d: DraftScript, handWritten: Record<string, string> | undefined): Record<string, string> {
  const script = joinScript(d);
  const said = (w: string) => new RegExp(`(?<![\\w])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`, "i").test(script);
  return { ...Object.fromEntries(Object.entries(d.pronunciations).filter(([w]) => said(w))), ...(handWritten ?? {}) };
}

/** A command-line flag like "-w" or "--width": a voice reads it as "dash w". */
const CLI_FLAG = /(?:^|\s)(--?[a-z][\w-]*)/i;
/** Things a voice can't read well: URLs and bare domains, markdown/handle symbols, emoji. */
const FORBIDDEN = /https?:|www\.|\b[a-z0-9-]+\.(com|org|io|dev|net|app|sh|ai|co)\b|[#@*_`<>]|\p{Extended_Pictographic}/iu;

/**
 * Words a new techie wouldn't follow, each with an everyday way to say it. Only words that can
 * always be swapped out: names of real tools (Docker, Git) stay, since the README may be about them.
 */
export const JARGON: Array<[RegExp, string]> = [
  [/\bcross[- ]platform\b/i, `name where it runs ("on Windows, Mac and Linux")`],
  [/\bconfigurable\b/i, `"you can change it"`],
  [/\bspin(?:s|ning)? (?:it |them )?up\b/i, `"start"`],
  [/\bself[- ]hosted\b/i, `"runs on your own computer" or "on your own server"`],
  [/\bagent[- ]native\b/i, `say what it does for you`],
  [/\barchitecture\b/i, `"how it fits together"`],
  [/\bretrieval[- ]augmented\b/i, `"lets AI answer from your own files"`],
  [/\borchestrat\w*/i, `"runs and manages"`],
  [/\bcontaineri[sz]\w*/i, `"packed in a box that runs anywhere"`],
  [/\bmicroservices?\b/i, `"small apps that work together"`],
  [/\bscalab\w*|\bscales? (?:up|out)\b/i, `"handles lots of users"`],
  [/\binfrastructure\b/i, `"servers" or "the stuff your app runs on"`],
  [/\bleverag\w*/i, `"use"`],
  [/\bseamless\w*/i, `say what actually happens`],
  [/\brobust\b/i, `"solid" or "doesn't break"`],
  [/\becosystem\b/i, `"tools" or "community"`],
  [/\bparadigm\b/i, `"way"`],
  [/\bextensib\w*|\bextensible\b/i, `"add your own plugins"`],
  [/\binteroperab\w*/i, `"works with"`],
  [/\bgranular\b/i, `"fine" or "detailed"`],
  [/\bmiddleware\b/i, `say what it does`],
  [/\bdeclarative\w*/i, `"you say what you want, it does the rest"`],
  [/\basynchronous\w*/i, `"in the background"`],
  [/\babstraction\w*/i, `say what it hides from you`],
  [/\bidempotent\b/i, `"safe to run twice"`],
  [/\bend[- ]to[- ]end\b(?! encrypt)/i, `"from start to finish"`],
  [/\bout of the box\b/i, `"right away"`],
  [/\bboilerplate\b/i, `"the boring setup code"`],
  [/\bdeterministic\w*/i, `"the same result every time"`],
  [/\bheadless\b/i, `"runs without a window"`],
  [/\bserverless\b/i, `"no server to look after"`],
  [/\bmonorepo\w*/i, `"one big project folder"`],
  [/\bwebhooks?\b/i, `"pings another app when something happens"`],
  [/\btype[- ]safe\w*/i, `"catches mistakes before you run it"`],
  [/\bAPIs?\b/, `"connects to other apps" or say what it lets you build`],
  [/\bSDKs?\b/, `"a toolkit for developers"`],
  [/\bCLI\b/, `"command line" or "terminal"`],
  [/\bTUI\b/, `"a simple screen in your terminal"`],
  [/\bLLMs?\b/, `"AI models"`],
  [/\bRAG\b/, `"lets AI answer from your own files"`],
  [/\bOS\b/, `"computer" or name the systems`],
];

/** Jargon in the voice-over, as fix-it notes (a word that is part of the project's name is fine). */
export function jargonProblems(script: string, projectName = ""): string[] {
  const out: string[] = [];
  // A project called "gemini-cli" may say its own name.
  const name = projectName.toLowerCase().replace(/[-_.]+/g, " ");
  for (const [re, plain] of JARGON) {
    const m = re.exec(script);
    if (m && !name.includes(m[0].toLowerCase())) out.push(`The voice-over says "${m[0]}", which a new techie won't follow. Rewrite that whole sentence in everyday words, saying what the viewer gets (one idea: ${plain}); don't just paste a swap in if the sentence then reads oddly.`);
  }
  return out;
}

/**
 * Everything wrong with a draft, phrased as instructions the model can act on. Mirrors what
 * `render` checks afterwards (beat keywords spoken in the demo, builder named on the builder card)
 * plus the README script guide's word counts.
 */
export function checkDraft(d: DraftScript, ctx: { builderNames: string[]; style?: StyleContext | undefined; projectName?: string }): string[] {
  const problems: string[] = [];
  const PART_WORDS = partWords(ctx.style?.style);
  const maxFront = ctx.style && ctx.style.style !== "straight" ? STYLED_MAX_FRONT_SHARE : MAX_FRONT_SHARE;
  if (!d.hook) problems.push(`"hook" (the on-screen line) is empty.`);
  else if (d.hook.length > 45) problems.push(`"hook" is ${d.hook.length} characters; keep it under 40.`);
  if (d.captionBeats.length < 2 || d.captionBeats.length > 3) problems.push(`Write 2 or 3 "captionBeats" (you wrote ${d.captionBeats.length}).`);
  for (const b of d.captionBeats) if (b.length > 30) problems.push(`Caption beat "${b}" is ${b.length} characters; keep each under 28.`);

  for (const id of PART_IDS) {
    const n = wordCount(d.script[id]);
    const [lo, hi] = PART_WORDS[id];
    if (n < lo - PART_SLACK || n > hi + PART_SLACK) problems.push(`script.${id} has ${n} words; it needs ${lo}-${hi}.`);
    if (!/[.!?]["')]?$/.test(d.script[id])) problems.push(`script.${id} must end with . ? or !`);
    if (FORBIDDEN.test(d.script[id])) problems.push(`script.${id} contains a URL, symbol, markdown or emoji; it is read aloud, so use plain words.`);
    const flag = CLI_FLAG.exec(d.script[id]);
    if (flag) problems.push(`script.${id} reads out the command-line flag "${flag[1]}"; describe what it does in plain words instead.`);
  }
  const questions = questionCount(d);
  if (questions > MAX_QUESTIONS) problems.push(`The script asks ${questions} questions; each one adds a pause to the voice-over. Use at most ${MAX_QUESTIONS} and turn the rest into plain statements.`);
  const same = (a: string) => a.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (d.hook && same(d.hook) === same(d.script.hook)) problems.push(`"hook" (the on-screen line) repeats script.hook word for word; write a different, shorter line for the screen.`);
  const words = PART_IDS.map((id) => wordCount(d.script[id]));
  const total = words.reduce((a, b) => a + b, 0);
  if (total < TOTAL_WORDS[0] || total > TOTAL_WORDS[1]) problems.push(`The voice-over has ${total} words in total; it needs ${TOTAL_WORDS[0]}-${TOTAL_WORDS[1]}.`);
  else if ((words[0]! + words[1]!) / total > maxFront) problems.push(`hook + features are ${words[0]! + words[1]!} of ${total} words; shorten the features so they end near the middle of the script.`);

  const spoken = keywords(d.script.features);
  for (const b of d.captionBeats) {
    const kw = [...keywords(b)];
    if (kw.length && !kw.some((k) => spoken.has(k))) problems.push(`Caption beat "${b}": none of its key words are spoken in script.features. Say one of them (${kw.join(", ")}) there, or reword the beat.`);
  }
  const builderSpoken = new Set(d.script.builder.split(/[\s,.!?'"-]+/).map(stem));
  const nameTokens = ctx.builderNames.flatMap((n) => n.split(/[\s,.!?'"-]+/)).map(stem).filter((t) => t.length > 2);
  if (nameTokens.length && !nameTokens.some((t) => builderSpoken.has(t))) problems.push(`script.builder must name the builder (${ctx.builderNames[0]}).`);
  problems.push(...jargonProblems(joinScript(d), ctx.projectName));
  if (ctx.style) {
    problems.push(...(d.invalidGags ?? []));
    const lateFrom = wordCount(`${d.script.hook} ${d.script.features} ${d.script.what}`);
    problems.push(...checkGags(d.gags ?? [], joinScript(d), { ...ctx.style, lateFrom }));
    if (ctx.style.style !== "straight" && ctx.style.recent?.length) problems.push(...repeatProblems(joinScript(d), d.gags ?? [], ctx.style.recent));
  }
  return problems;
}
