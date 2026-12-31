import { z } from "zod";

export const TierSchema = z.enum(["A", "B", "C", "D", "R", "E"]);

export const MediaSchema = z.object({
  id: z.string(),
  role: z.enum(["hook", "demo", "screenshot", "logo", "extra"]),
  kind: z.enum(["video", "image"]),
  /** Relative to the reel folder. */
  file: z.string(),
  sourceUrl: z.string(),
  width: z.number(),
  height: z.number(),
  duration: z.number(),
  sourceDuration: z.number(),
  alt: z.string(),
  section: z.string().nullable(),
  readmeOrder: z.number(),
});

export const ReadmeBlockSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("heading"), depth: z.number(), text: z.string() }),
  z.object({ type: z.literal("paragraph"), text: z.string() }),
  z.object({ type: z.literal("list"), ordered: z.boolean(), items: z.array(z.string()) }),
  z.object({ type: z.literal("code"), lang: z.string(), text: z.string() }),
  z.object({ type: z.literal("quote"), text: z.string() }),
  /** A README image/video; mediaId points into `media` (null if that media was filtered out). */
  z.object({ type: z.literal("media"), mediaId: z.string().nullable() }),
]);

export const TerminalCommandSchema = z.object({
  cmd: z.string(),
  output: z.array(z.string()),
  kind: z.enum(["install", "usage"]),
});

/**
 * A joke visual shown over the reel while the words in `at` are spoken (src/humor/gags.ts).
 * The script writer picks the type and text; `file`/`series`/`credit` are filled in when its
 * picture or prices are fetched.
 */
const gagAt = z.string();
export const GagSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("emoji"), at: gagAt, emoji: z.string(), motion: z.enum(["pop", "bounce", "shake", "spin", "fall", "rain", "burst", "flyby"]), file: z.string().optional() }),
  /** A rubber stamp slammed onto the screen. */
  z.object({ type: z.literal("stamp"), at: gagAt, text: z.string() }),
  /** "Nope vs yep": the thing to avoid (red cross) next to the better one (green tick). */
  z.object({ type: z.literal("vs"), at: gagAt, nope: z.string(), yep: z.string() }),
  /** A progress bar that crawls and stalls at `percent`. */
  z.object({ type: z.literal("loading"), at: gagAt, label: z.string(), percent: z.number().min(0).max(100) }),
  /** A camera punch-in with a shake on the whole frame, with an optional one-word reaction. */
  z.object({ type: z.literal("zoom"), at: gagAt, text: z.string().optional() }),
  z.object({
    type: z.literal("meme"),
    at: gagAt,
    template: z.string(),
    /** Above the picture (reaction templates). */
    caption: z.string().optional(),
    /** Into the blank panels, top to bottom (label templates). */
    labels: z.array(z.string()).optional(),
    file: z.string().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    layout: z.object({ x0: z.number(), x1: z.number(), rows: z.number() }).optional(),
  }),
  z.object({ type: z.literal("photo"), at: gagAt, query: z.string(), caption: z.string().optional(), file: z.string().optional(), credit: z.string().optional(), width: z.number().optional(), height: z.number().optional() }),
  z.object({ type: z.literal("chart"), at: gagAt, ticker: z.string(), range: z.enum(["1mo", "6mo", "1y", "2y", "5y"]), label: z.string(), series: z.array(z.number()).optional() }),
  z.object({ type: z.literal("card"), at: gagAt, kind: z.enum(["notification", "headline"]), title: z.string(), body: z.string().optional() }),
  z.object({ type: z.literal("text"), at: gagAt, lines: z.array(z.string()) }),
]);
export type Gag = z.infer<typeof GagSchema>;

export const SpecSchema = z.object({
  _todo: z.string().optional(),

  // ── Hand-written (empty after init) ──────────────────────────────
  /** Bold on-screen line shown from frame 0. */
  hook: z.string(),
  /** 2-3 short on-screen lines. */
  captionBeats: z.array(z.string()),
  /** ~60-85 words, ~30s of speech. */
  voiceoverScript: z.string(),
  /** How the script is funny (src/humor/styles.ts), picked at random per reel by `reel script`. */
  style: z.string().optional(),
  /** Joke visuals over the reel, timed to the words they go with. */
  gags: z.array(GagSchema).optional(),
  /**
   * Publishing copy, written with the script (`reel script`, or `reel captions` for older reels).
   * The Instagram caption is built around it (src/publish/text.ts).
   */
  post: z
    .object({
      /** 2-3 sentences: what it does and why you'd want it. */
      pitch: z.string(),
      /** Exactly 5 (Instagram's limit), e.g. ["#opensource", "#rustlang", ...]. */
      hashtags: z.array(z.string()),
    })
    .optional(),

  // ── Optional overrides ───────────────────────────────────────────
  /** Voice id for the TTS provider (default: the house voices F1 and M3, taking turns). */
  voice: z.string().optional(),
  ttsProvider: z.enum(["kokoro", "elevenlabs", "supertonic"]).optional(),
  /** Speaking rate multiplier (default: the provider's own). */
  voiceSpeed: z.number().min(0.7).max(1.4).optional(),
  /** Spoken substitutions, e.g. { "lazygit": "lazy git" }. Captions keep the original words. */
  pronunciations: z.record(z.string(), z.string()).optional(),
  /** Music file name in music/, or "none". Default: auto-pick if music/ has tracks. */
  music: z.string().optional(),

  // ── Extracted by `reel init` ─────────────────────────────────────
  version: z.literal(1),
  slug: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  repo: z.object({
    owner: z.string(),
    name: z.string(),
    fullName: z.string(),
    url: z.string(),
    description: z.string().nullable(),
    stars: z.number(),
    forks: z.number(),
    language: z.string().nullable(),
    topics: z.array(z.string()),
    homepage: z.string().nullable(),
    defaultBranch: z.string(),
    license: z.string().nullable(),
    lastCommitAt: z.string().nullable(),
    archived: z.boolean(),
    readmePath: z.string(),
  }),
  owner: z.object({
    login: z.string(),
    name: z.string().nullable(),
    type: z.string(),
    url: z.string(),
    avatarUrl: z.string(),
    /** Relative to the reel folder. */
    avatarFile: z.string().nullable(),
    twitter: z.string().nullable(),
  }),
  tier: z.object({
    chosen: TierSchema,
    candidates: z.array(TierSchema),
    reason: z.string(),
    overridden: z.boolean(),
  }),
  media: z.array(MediaSchema),
  filtered: z.array(z.object({ url: z.string(), reason: z.string() })),
  readme: z.object({
    intro: z.string().nullable(),
    /** Headings the "What it is" scene zooms into (editable). */
    highlights: z.array(z.string()),
    blocks: z.array(ReadmeBlockSchema),
  }),
  terminal: z
    .object({
      commands: z.array(TerminalCommandSchema),
      binaries: z.array(z.string()),
      cliSignals: z.array(z.string()),
    })
    .nullable(),
  site: z
    .object({
      url: z.string(),
      /** Relative to the reel folder; null until recorded (Tier C). */
      recording: z.string().nullable(),
    })
    .nullable(),
  warnings: z.array(z.string()),
});

export type Spec = z.infer<typeof SpecSchema>;
export type SpecMedia = z.infer<typeof MediaSchema>;
export type SpecReadmeBlock = z.infer<typeof ReadmeBlockSchema>;
export type SpecTier = z.infer<typeof TierSchema>;

export const WORDS_MIN = 60;
export const WORDS_MAX = 85;

export function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

/** Check the hand-written fields before rendering. Errors block the render; warnings don't. */
export function checkReady(spec: Spec): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (spec.tier.chosen === "E") errors.push("tier is E (README too thin to show); this repo isn't suitable for a solo reel.");
  if (!spec.hook.trim()) errors.push(`"hook" is empty: write the bold on-screen line shown in the first frame.`);
  else if (spec.hook.length > 60) warnings.push(`"hook" is ${spec.hook.length} chars; under ~45 reads best on a phone.`);

  const beats = spec.captionBeats.map((b) => b.trim()).filter(Boolean);
  if (beats.length < 2 || beats.length > 3) errors.push(`"captionBeats" needs 2-3 non-empty lines (has ${beats.length}).`);

  const words = wordCount(spec.voiceoverScript);
  if (words === 0) errors.push(`"voiceoverScript" is empty: write ~${WORDS_MIN}-${WORDS_MAX} words (~30s).`);
  else if (words < 40 || words > 110) errors.push(`"voiceoverScript" has ${words} words; it needs ~${WORDS_MIN}-${WORDS_MAX} for a 25-35s reel.`);
  else if (words < WORDS_MIN || words > WORDS_MAX) warnings.push(`"voiceoverScript" has ${words} words (target ${WORDS_MIN}-${WORDS_MAX}).`);

  return { errors, warnings };
}
