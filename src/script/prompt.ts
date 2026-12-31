import { gagGuide, gagMenu, type GagMenu } from "../humor/gags.js";
import type { HumorMaterial } from "../humor/sources.js";
import { recentJokesNote, shuffler, styleById, type RecentReel, type StyleId } from "../humor/styles.js";
import { builderDisplayName } from "../lib/text.js";
import type { Spec, SpecReadmeBlock } from "../spec/schema.js";
import type { ChatMessage } from "./provider.js";
import { partWords, TOTAL_WORDS } from "./validate.js";

/** The style a reel is written in and today's joke material (src/humor). */
export interface HumorOptions {
  style: StyleId;
  material: HumorMaterial | null;
  /** The gag types, templates and motions this reel may use (default: drawn at random). */
  menu?: GagMenu;
  /** Recently scripted reels, so jokes and visuals don't repeat. */
  recent?: RecentReel[];
  /** Randomness for shuffling the material (tests pass a fixed one). */
  rand?: () => number;
}

/** Funny styles may joke about the world, but facts about the project still come only from its README. */
const STYLED_SYSTEM = `You write voice-over scripts for ~30-second vertical promo reels (Instagram Reels) that show off an open-source GitHub project and credit the person or team who built it.
The voice is funny, punchy and plain-spoken, like a friend with good memes showing you something cool. It is read aloud by a text-to-speech voice, so write words to be heard: no emojis, hashtags, URLs, markdown or symbols, and spell out anything a voice would stumble on (numbers and money in words).
Say it so anyone who uses a computer gets it, from someone who just started coding to a developer with twenty years behind them: everyday words, short sentences (under fifteen words each), and what the project does for the viewer rather than how it is built. Skip buzzwords and acronyms ("cross-platform", "self-hosted", "agent-native", "API", "CLI", "LLM"); if a technical name can't be avoided, add a few plain words saying what it is ("Docker, the tool that runs apps in a box").
Facts about the project come ONLY from the material you are given: never invent features, numbers or claims about it. The joke's turn to the project must stay true too: don't say it makes something free, removes a need, or beats a product unless the README says exactly that. Write full, natural sentences, not clipped notes ("Deploy any app with one click.", not "Deploy app one click."). The jokes may use the joke material you are given (real headlines, real prices, real lists, checked facts) or exaggerations so impossible that nobody would believe them. Never make up a real-world fact, and never say anything about a real person's private life, relationships, family, health or crimes.
Answer with a single JSON object and nothing else.`;

/** README excerpt budget: keeps the whole prompt small (well under 8K tokens), so free tiers stay fast. */
const README_WORD_BUDGET = 1500;

const SYSTEM = `You write voice-over scripts for ~30-second vertical promo reels (Instagram Reels) that show off an open-source GitHub project and credit the person or team who built it.
The voice is calm, warm and curious, like a good teacher explaining something useful. Each sentence leads to the next ("so", "and", "which means"), and someone who has never heard of the project ends up knowing what it is, what problem it solves and who it's for. No jokes, puns, memes, hype or references to the news or famous people. It is read aloud by a text-to-speech voice, so write words to be heard: no emojis, hashtags, URLs, markdown or symbols, and spell out anything a voice would stumble on.
Say it so anyone who uses a computer gets it, from someone who just started coding to a developer with twenty years behind them: everyday words, short sentences (under fifteen words each), and what the project does for the viewer rather than how it is built. Skip buzzwords and acronyms ("cross-platform", "self-hosted", "agent-native", "API", "CLI", "LLM"); if a technical name can't be avoided, add a few plain words saying what it is ("Docker, the tool that runs apps in a box").
Use ONLY facts from the material you are given. Never invent features, numbers or claims.
Answer with a single JSON object and nothing else.`;

function blockText(b: SpecReadmeBlock): string {
  switch (b.type) {
    case "heading":
      return `${"#".repeat(Math.min(b.depth, 4))} ${b.text}`;
    case "paragraph":
    case "quote":
      return b.text;
    case "list":
      return b.items.map((i) => `- ${i}`).join("\n");
    case "code":
      return `\`\`\`${b.lang}\n${b.text.split("\n").slice(0, 8).join("\n")}\n\`\`\``;
    case "media":
      return "";
  }
}

/** README from the intro onward (skipping title/badge clutter before it), within the word budget. */
export function readmeExcerpt(spec: Spec): string {
  const blocks = spec.readme.blocks;
  const intro = blocks.findIndex((b) => b.type === "paragraph");
  const out: string[] = [];
  let words = 0;
  for (const b of blocks.slice(Math.max(0, intro))) {
    const text = blockText(b).trim();
    if (!text) continue;
    const n = text.split(/\s+/).length;
    if (words + n > README_WORD_BUDGET) break;
    out.push(text);
    words += n;
  }
  return out.join("\n\n");
}

/** What the viewer sees during the demo, so the caption beats can match it. */
function visualsNote(spec: Spec): string {
  const tier = spec.tier.chosen;
  if (tier === "A" || tier === "B") {
    const shown = spec.media.filter((m) => m.role !== "logo");
    const sections = [...new Set(shown.map((m) => m.section).filter((s): s is string => Boolean(s)))];
    const what = tier === "A" ? "demo clips" : "screenshots";
    return sections.length
      ? `The demo shows ${what} from these README sections (pick caption beats that match them, in this order where possible): ${sections.map((s) => `"${s}"`).join(", ")}.`
      : `The demo shows ${shown.length} ${what} from the README.`;
  }
  if (tier === "C") return "The demo shows a scroll through the project's website.";
  if (tier === "D") {
    const cmds = (spec.terminal?.commands ?? []).filter((c) => c.kind === "usage").slice(0, 4).map((c) => c.cmd);
    return `The demo shows a terminal typing these commands: ${cmds.map((c) => `\`${c}\``).join(", ")}.`;
  }
  // Tier R: beats are matched to README sections by shared words, so offer the real headings.
  const headings = spec.readme.blocks.filter((b): b is Extract<SpecReadmeBlock, { type: "heading" }> => b.type === "heading" && b.depth >= 2).map((b) => b.text).slice(0, 15);
  const list = headings.length ? ` Its sections: ${headings.map((h) => `"${h}"`).join(", ")}.` : "";
  return `The demo scrolls through the README itself, jumping to the part that shares the most words with each caption beat (the opening paragraph or one of its sections), so each beat should use words from the README text or from a section heading.${list}`;
}

/**
 * The first request: project facts, README excerpt, and the script rules. With `feedback` (a
 * reviewer's Remake note), the previous script and the note are added so the rewrite addresses it.
 */
export function buildScriptPrompt(spec: Spec, opts: { feedback?: string | undefined; humor?: HumorOptions | undefined } = {}): ChatMessage[] {
  const humor = opts.humor && opts.humor.style !== "straight" ? opts.humor : undefined;
  const builder = builderDisplayName(spec.owner.name ?? spec.owner.login);
  const isOrg = spec.owner.type === "Organization";
  const facts = [
    `Project: ${spec.repo.name} (github.com/${spec.repo.fullName})`,
    spec.repo.description ? `Description: ${spec.repo.description}` : null,
    `Built by: ${builder}${isOrg ? ` (an organisation: say "the ${builder} team" or "the ${builder} community")` : " (a person)"}`,
    spec.repo.language ? `Main language: ${spec.repo.language}` : null,
    spec.repo.license ? `License: ${spec.repo.license} (open source)` : "Open source on GitHub",
    spec.repo.topics.length ? `Topics: ${spec.repo.topics.join(", ")}` : null,
  ].filter(Boolean);

  const p = partWords(humor?.style);
  const style = humor ? styleById(humor.style) : null;
  const material = humor && humor.material && style ? style.material(humor.material, shuffler(humor.rand)) : "";
  const menu = humor ? (humor.menu ?? gagMenu(humor.style, humor.material, (humor.recent ?? []).map((r) => r.gags), humor.rand)) : null;
  const told = humor ? recentJokesNote(humor.recent ?? []) : "";
  const styleBlock = style
    ? `

This reel's style: ${style.id.toUpperCase()}. ${style.brief}
The joke opens the reel and the project is still the star: after the hook, the features, what and builder parts are about the project. The joke must land in the first sentence.${material ? `

Joke material for today (${humor!.material!.date}):
${material}` : ""}${told ? `

${told}` : ""}`
    : "";
  const hookPart = humor
    ? `1. hook (${p.hook[0]}-${p.hook[1]} words, 1-2 sentences): the joke from this reel's style, turning to what the project does for the viewer or what it replaces. Don't start with "Someone built".`
    : `1. hook (${p.hook[0]}-${p.hook[1]} words, 1 sentence): the everyday problem this project solves, as a plain statement or a question the viewer would say yes to ("When did you last look away from your screen?"), or the concrete thing they get ("Turn any website into a tiny desktop app with one command."). The features part then answers it. Don't start with "Someone built".`;
  const ctaPart = humor
    ? `5. cta (${p.cta[0]}-${p.cta[1]} words, 1-2 sentences): a short callback to the joke is great, then e.g. "Link's in the comments."`
    : `5. cta (${p.cta[0]}-${p.cta[1]} words, 1 sentence): e.g. "The link is in the comments."`;
  const user = `${facts.join("\n")}

${visualsNote(spec)}

README (excerpt):
"""
${readmeExcerpt(spec)}
"""${styleBlock}

Write the reel. The voice-over has five parts, spoken in this order while matching scenes are on screen:
${hookPart}
2. features (${p.features[0]}-${p.features[1]} words, 3-5 short sentences): the caption beats in order. Say each beat's key word out loud here. A question followed by its answer works well ("Messy history? Interactive rebase takes a few keystrokes."), but use at most 2 questions in the whole script: each one adds a pause. Features are what the project does for its user: never installation, setup, configuration, ports, firewall rules or troubleshooting steps.${humor ? "" : ` Explain, don't list: start by answering the hook ("So here's a small app that does it for you."), then say what happens and what that does for the viewer, each sentence following from the one before. Full spoken sentences only: no lists of features, no fragments, no labels like "Default:".`}
3. what (${p.what[0]}-${p.what[1]} words, 1-2 sentences): "It's called ${spec.repo.name}, a ..." and what it is the way you'd tell a friend ("a free app that...", "a tool that..."), not the README's technical label.
4. builder (${p.builder[0]}-${p.builder[1]} words, 1 sentence): name the builder (${isOrg ? `"the ${builder} team"` : builder}), plus a detail like the language or that it's open source (say "open source"; don't read out license names or version numbers).
${ctaPart}
Total ${TOTAL_WORDS[0]}-${TOTAL_WORDS[1]} words. Every part ends with . ? or !

Also write:
- "hook": the bold on-screen line for the first frame, under 40 characters (not the same sentence as the spoken hook). Name the concrete outcome or the thing it replaces ("One-command website-to-app converter", "USB boot tool, no reformat needed"); never vague praise like "magic", "dazzles", "thinks", "effortlessly" or "instantly". If it runs on a computer people own, name it (Windows, Mac, Linux, your browser, your phone), and if it fixes an everyday annoyance or beats a built-in tool, say so plainly ("A Windows firewall that actually works").
- "captionBeats": 2 or 3 short on-screen feature labels (under 28 characters each), in the same order as the features part.
- "pronunciations": only for project names and jargon a text-to-speech voice would misread, mapping the word as written to how to say it (e.g. {"lazygit": "lazy git", "stdin": "standard in", "TUI": "T U I"}). Leave out common tech words the voice already knows (JSON, GitHub, macOS, iOS, HTTPS, CLI, npm), and never spell out letter by letter a word people say as a word (JSON is "jay-son", not "J S O N"). Use {} if none.${humor && menu ? `\n- ${gagGuide(humor.material, menu)}` : ""}

${humor ? `Example of a funny voice-over in another style (Stretchly, absurd, 70 words):
hook: "Install Stretchly and you'll grow two inches taller. Okay, not really."
features: "But every hour it takes over your screen and makes you stand up. Mini breaks, long breaks, stretch ideas. You can snooze it, but it knows."
what: "It's called stretchly, a free break reminder for Windows, Mac and Linux."
builder: "It was built by Jan Hovancik, and it's open source."
cta: "Your spine says thanks. Link's in the comments."

Use the style above, not this one, and write your own jokes: never reuse these.

The structure to follow (lazygit, 69 words):` : "Example of a good voice-over (lazygit, 69 words):"}
hook: "Git is powerful, but its commands are easy to forget."
features: "So here's a simple screen for it. Want to save just one changed line? Press space. Messed up your history? You can fix it in a few keystrokes."
what: "It's called lazygit, a free tool that shows your branches and changes at a glance."
builder: "It was built by Jesse Duffield, and it's open source."
cta: "The link is in the comments."

Answer with JSON exactly in this shape:
{"hook": "...", "captionBeats": ["...", "..."], "script": {"hook": "...", "features": "...", "what": "...", "builder": "...", "cta": "..."}, "pronunciations": {}${humor ? `, "gags": [...]` : ""}}`;

  const feedback = opts.feedback?.trim();
  const remake = feedback
    ? `

This is a rewrite. The previous version:
On-screen hook: ${spec.hook || "(none)"}
Caption beats: ${spec.captionBeats.join(" | ") || "(none)"}
Voice-over: ${spec.voiceoverScript || "(none)"}

The reviewer asked for these changes (follow them, as long as the rules above still hold):
"""
${feedback}
"""`
    : "";

  return [
    { role: "system", content: humor ? STYLED_SYSTEM : SYSTEM },
    { role: "user", content: user + remake },
  ];
}
