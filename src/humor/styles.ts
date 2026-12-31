import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { paths } from "../lib/paths.js";
import type { Gag } from "../spec/schema.js";
import { KNOWN_MOMENTS, type HumorMaterial } from "./sources.js";

/**
 * How a reel is funny. One is picked at random per reel (never one of the last few used), and the
 * material shown to the script writer is shuffled, so no two reels read alike.
 */
export type StyleId = "straight" | "absurd" | "pun" | "relatable" | "news" | "stocks" | "billionaire" | "meme";
export const STYLE_IDS: StyleId[] = ["straight", "absurd", "pun", "relatable", "news", "stocks", "billionaire", "meme"];

interface Style {
  id: StyleId;
  /** Relative chance of being picked. */
  weight: number;
  /** What the writer is asked to do. */
  brief: string;
  /** The material this style draws on, as prompt text. */
  material: (m: HumorMaterial, shuffle: <T>(xs: T[]) => T[]) => string;
}

const list = (title: string, xs: string[], n: number) => (xs.length ? `${title}:\n${xs.slice(0, n).map((x) => `- ${x}`).join("\n")}` : "");
const memeFlavor = (m: HumorMaterial, shuffle: <T>(xs: T[]) => T[]) => list("Meme posts people upvoted this week (for tone and formats; adapt, never copy whole)", shuffle(m.memes), 10);

const STYLES: Style[] = [
  { id: "straight", weight: 0.6, brief: "No gimmick this time: a clean, confident pitch, like the example below. Use no gags.", material: () => "" },
  {
    id: "absurd",
    weight: 1,
    brief: `Open with an over-the-top, obviously impossible promise ("Birds can fly. Fish can swim. And now your PDFs can talk.", "Install this and you'll grow two inches taller.", "Coolify users already moved to Mars."), then turn with a deadpan "Okay, not really." (or similar) into the real feature. The promise must be so impossible that nobody could believe it: flying, other planets, growing taller, talking objects, time travel. Never a believable promise about money, health, security or results ("makes you ten thousand a month", "never get hacked"): those read like scam ads. A callback in the cta is a plus.`,
    material: memeFlavor,
  },
  {
    id: "pun",
    weight: 1,
    brief: `Build the hook around a pun or wordplay on the project's name, what it does, or its everyday topic (a mail tool "delivers", a git tool "commits to you"). One groan-worthy pun in the hook, and at most one more later. The pun must still say what the project does.`,
    material: memeFlavor,
  },
  {
    id: "relatable",
    weight: 1,
    brief: `Open by roasting the viewer's own life in a way they recognise: screen time, the 47 open tabs, the cloud bill, the boss, the 2 AM bug, the spine shaped like a question mark, the downloads folder. Keep it affectionate. Then show how this project fixes exactly that. A callback in the cta is a plus.`,
    material: memeFlavor,
  },
  {
    id: "news",
    weight: 1,
    brief: `Open with a joke about one real story from today's headlines or searches below (pick one that connects to the project or makes a funny contrast), then turn to the project. Say only what the headline says: no added details, no guesses. Skip tragedies, deaths, disasters, crimes, elections and wars: pick something people can laugh at.`,
    material: (m, shuffle) => [list("Today's tech news (Hacker News front page)", shuffle(m.techNews), 10), list("Today's headlines", shuffle(m.news), 10), list("What people are searching today (with the story behind it)", shuffle(m.trends), 8)].filter(Boolean).join("\n\n"),
  },
  {
    id: "stocks",
    weight: 1,
    brief: `Open with a joke about a real stock move from the data below (a crash, a comeback, a wild year) or a checked fact, then compare it to the viewer or the project ("Nvidia lost 590 billion dollars in a day and Jensen didn't even change jackets. You lose sleep over a 20 dollar subscription."). Use the numbers exactly as given, rounded and said in words. Add a "chart" gag for that ticker.`,
    material: (m, shuffle) =>
      [
        m.stocks.length
          ? `Stock moves (real, as of ${m.date}):\n${shuffle(m.stocks)
              .map((s) => `- ${s.ticker} (${s.company}): ${s.price} dollars, ${s.change1wPct}% this week, ${s.change1yPct}% over a year; fell ${s.maxDrawdown1yPct}% from its high this year and is ${s.reboundFromLowPct}% up from that low`)
              .join("\n")}`
          : "",
        list("Checked facts you may use", KNOWN_MOMENTS, 10),
      ]
        .filter(Boolean)
        .join("\n\n"),
  },
  {
    id: "billionaire",
    weight: 1,
    brief: `Open with a joke comparing the viewer (or the project's price: free) to a billionaire, using the real list or checked facts below ("Jeff Bezos's yacht has its own yacht. Your side project's cloud bill is paying for the fuel."). Only public, business facts: never anyone's private life, relationships, family, health, or anything not given below.`,
    material: (m, shuffle) =>
      [
        m.billionaires.length ? `The richest people today (Forbes real-time list):\n${m.billionaires.map((b) => `- #${b.rank} ${b.name}: about ${b.worthBillions} billion dollars (${b.source})`).join("\n")}` : "",
        list("Checked facts you may use", shuffle([...KNOWN_MOMENTS]), 10),
        list("Today's headlines that mention them", m.news.filter((t) => m.billionaires.some((b) => t.includes(b.name.split(" ").at(-1)!))), 6),
      ]
        .filter(Boolean)
        .join("\n\n"),
  },
  {
    id: "meme",
    weight: 1,
    brief: `Write it like a meme: use a well-known meme format in the voice-over and on screen ("Nobody: ... Me: ...", "POV: ...", "Expectation versus reality", "Tell me you're a developer without telling me", "It's giving ..."), inspired by what's trending below. Add a "meme" gag (a template from the list with a caption) or a "text" gag spelling out the format.`,
    material: (m, shuffle) => list("Meme posts people upvoted this week (adapt the format or joke, never copy a post whole)", shuffle(m.memes), 15),
  },
];

export const styleById = (id: StyleId): Style => STYLES.find((s) => s.id === id)!;

/** A recently scripted reel: its style, its gags and the joke it opened with. */
export interface RecentReel {
  slug: string;
  style: StyleId;
  gags: Gag[];
  /** The joke: the first ~25 words of the voice-over plus its last ~12 (the callback). */
  opener: string;
  at: string;
  /** Kokoro voice id it was voiced with (unset means the house voice). */
  voice?: string;
}

/** Recently scripted reels that have a style, newest first (`except`: the reel being rewritten). */
export async function recentReels(n = 12, except?: string): Promise<RecentReel[]> {
  const dirs = await readdir(paths.reels).catch(() => [] as string[]);
  const rows: RecentReel[] = [];
  await Promise.all(
    dirs.map(async (d) => {
      if (d === except) return;
      try {
        const spec = JSON.parse(await readFile(path.join(paths.reels, d, "spec.json"), "utf8")) as { style?: string; updatedAt?: string; voiceoverScript?: string; gags?: Gag[]; voice?: string };
        if (!spec.style || !STYLE_IDS.includes(spec.style as StyleId)) return;
        const words = (spec.voiceoverScript ?? "").split(/\s+/).filter(Boolean);
        const opener = words.length > 37 ? `${words.slice(0, 25).join(" ")} ... ${words.slice(-12).join(" ")}` : words.join(" ");
        rows.push({ slug: d, style: spec.style as StyleId, gags: spec.gags ?? [], opener, at: spec.updatedAt ?? "", ...(spec.voice ? { voice: spec.voice } : {}) });
      } catch {
        // Not a reel folder.
      }
    }),
  );
  return rows.sort((a, b) => b.at.localeCompare(a.at)).slice(0, n);
}

/** A voice id's gender: Supertonic "F1"/"M3", Kokoro "af_heart"/"am_michael". */
export const voiceIsMale = (voice: string): boolean => /^(?:[a-z]m_|M[1-5]$)/.test(voice);

/**
 * The voice for the next reel: the other gender from the last scripted reel's, so reels take
 * turns (female, male, female...). With no reel before it, the female house voice.
 */
export function nextVoice(last: RecentReel | undefined, voices: { female: string; male: string }): string {
  if (!last) return voices.female;
  return voiceIsMale(last.voice ?? voices.female) ? voices.female : voices.male;
}

/** Styles of the most recently scripted reels, newest first. */
export async function recentStyles(n = 3, except?: string): Promise<StyleId[]> {
  return (await recentReels(n, except)).map((r) => r.style);
}

/** Words that say nothing about a joke: a 3-word run must have two words outside this list to count. */
const FILLER = new Set(
  "a an the and or but so to of in on at for with by from is are was were be been it its it's this that these those you your you're i me my we our they their he she his her them as if not no yes do does did just can will would could should has have had about into than then there here what who how all any some more most very really okay ok also even still now new one link links comments comment called open source built team repo check out".split(" "),
);
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);

function shingles(text: string): Set<string> {
  const w = words(text);
  const out = new Set<string>();
  for (let i = 0; i + 3 <= w.length; i++) {
    const g = w.slice(i, i + 3);
    if (g.filter((x) => !FILLER.has(x)).length >= 2) out.add(g.join(" "));
  }
  return out;
}

const gagText = (g: Gag): string => {
  switch (g.type) {
    case "meme":
      return [g.caption ?? "", ...(g.labels ?? [])].join(" . ");
    case "text":
      return g.lines.join(" . ");
    case "card":
      return `${g.title} . ${g.body ?? ""}`;
    case "stamp":
    case "zoom":
      return g.text ?? "";
    case "vs":
      return `${g.nope} . ${g.yep}`;
    case "loading":
      return g.label;
    case "photo":
      return g.caption ?? "";
    case "chart":
      return g.label;
    case "emoji":
      return "";
  }
};

/**
 * A joke, topic or emoji a recent reel already used. Compares the draft's opening and closing
 * lines and its gag text with recent reels' (shared 3-word runs of real words), so "Nvidia lost
 * five hundred ninety billion" or a reused meme caption sends the draft back for a new joke.
 */
export function repeatProblems(script: string, gags: Gag[], recent: RecentReel[]): string[] {
  const problems: string[] = [];
  const w = script.split(/\s+/).filter(Boolean);
  const mine = shingles(`${w.slice(0, 25).join(" ")} . ${w.slice(-12).join(" ")} . ${gags.map(gagText).join(" . ")}`);
  for (const r of recent) {
    const theirs = shingles(`${r.opener} . ${r.gags.map(gagText).join(" . ")}`);
    const shared = [...mine].filter((s) => theirs.has(s));
    if (shared.length) problems.push(`The joke repeats a recent reel (${r.slug}: "${shared[0]}"). Every reel needs a brand-new joke, topic and punchline: pick something else from the material.`);
  }
  const usedEmoji = new Set(recent.slice(0, 8).flatMap((r) => r.gags.flatMap((g) => (g.type === "emoji" ? [g.emoji] : []))));
  for (const g of gags) if (g.type === "emoji" && usedEmoji.has(g.emoji)) problems.push(`The emoji ${g.emoji} was used in a recent reel; pick a different one.`);
  return [...new Set(problems)];
}

/** Prompt text: the jokes recent reels told, so the writer steers clear of them. */
export function recentJokesNote(recent: RecentReel[]): string {
  const told = recent.filter((r) => r.style !== "straight").slice(0, 12);
  if (!told.length) return "";
  return `Jokes recent reels already told. Never reuse their joke, topic, comparison, punchline or wording; find a new angle:\n${told.map((r) => `- (${r.style}) ${r.opener}`).join("\n")}`;
}

/** A random style, never one of `recent`; styles whose material didn't load are skipped. */
export function pickStyle(recent: StyleId[], material: HumorMaterial, rand: () => number = Math.random): StyleId {
  const usable = STYLES.filter((s) => {
    if (s.id === "news") return material.news.length + material.techNews.length + material.trends.length > 0;
    if (s.id === "meme") return material.memes.length > 0 || material.memeTemplates.length > 0;
    return true;
  });
  const fresh = usable.filter((s) => !recent.includes(s.id));
  const pool = fresh.length ? fresh : usable;
  const total = pool.reduce((sum, s) => sum + s.weight, 0);
  let r = rand() * total;
  for (const s of pool) {
    r -= s.weight;
    if (r <= 0) return s.id;
  }
  return pool.at(-1)!.id;
}

export function shuffler(rand: () => number = Math.random) {
  return <T>(xs: T[]): T[] => {
    const out = [...xs];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
}
