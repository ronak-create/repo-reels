import path from "node:path";
import { exists, hash, writeFileAtomic } from "../lib/cache.js";
import { log } from "../lib/log.js";
import { paths } from "../lib/paths.js";
import { GagSchema, type Gag } from "../spec/schema.js";
import { stockSeries, UA, type HumorMaterial } from "./sources.js";

/**
 * Gags: the joke visuals a script asks for. The writer picks a type and its text; this module
 * checks them against the script and fetches what they show (emoji art, meme templates, licensed
 * photos, stock prices) into reels/<slug>/assets/gags/. The renderer only lays them out.
 */

export const MAX_GAGS = 3;
const LIMITS = { at: [2, 7], caption: 60, title: 44, body: 90, line: 32, lines: 4, label: 30, stamp: 18, vs: 30 } as const;

export type GagType = Gag["type"];
export type EmojiMotion = Extract<Gag, { type: "emoji" }>["motion"];
export const GAG_TYPES: GagType[] = ["emoji", "meme", "photo", "chart", "card", "text", "stamp", "vs", "loading", "zoom"];
export const EMOJI_MOTIONS: EmojiMotion[] = ["pop", "bounce", "shake", "spin", "fall", "rain", "burst", "flyby"];
/** Motions that stay clear of the middle of the screen, so they can go over the builder and end cards. */
export const EDGE_MOTIONS: EmojiMotion[] = ["rain", "burst", "flyby"];

/**
 * What one reel may use: a few gag types, meme templates and emoji motions drawn at random, with
 * whatever recent reels used left out or made rare. Left to itself the model picks the same meme
 * (Drake) and the same emoji rain every time; the menu makes every reel look different.
 */
export interface GagMenu {
  types: GagType[];
  templates: string[];
  motions: EmojiMotion[];
}

/** The gags of recently scripted reels, newest first. */
export type RecentGags = Gag[][];

function weightedPick<T>(pool: T[], weight: (x: T) => number, n: number, rand: () => number): T[] {
  const left = [...pool];
  const out: T[] = [];
  while (out.length < n && left.length) {
    const total = left.reduce((s, x) => s + weight(x), 0);
    let r = rand() * total;
    let i = 0;
    for (; i < left.length - 1; i++) {
      r -= weight(left[i]!);
      if (r <= 0) break;
    }
    out.push(left.splice(i, 1)[0]!);
  }
  return out;
}

export function gagMenu(style: string, material: HumorMaterial | null, recent: RecentGags, rand: () => number = Math.random): GagMenu {
  const usedTypes = new Set(recent.slice(0, 3).flat().map((g) => g.type));
  const usedMotions = new Set(recent.slice(0, 4).flat().flatMap((g) => (g.type === "emoji" ? [g.motion] : [])));
  const usedTemplates = new Set(recent.slice(0, 10).flat().flatMap((g) => (g.type === "meme" ? [g.template.toLowerCase()] : [])));

  // Stocks always get their chart; charts make no sense anywhere else.
  const forced: GagType[] = style === "stocks" ? ["chart"] : style === "meme" ? [rand() < 0.5 ? "meme" : "text"] : [];
  const pool = GAG_TYPES.filter((t) => t !== "chart" && !forced.includes(t) && (t !== "meme" || material?.memeTemplates.length));
  const types = [...forced, ...weightedPick(pool, (t) => (usedTypes.has(t) ? 0.25 : 1), 4 - forced.length, rand)];

  const allTemplates = material?.memeTemplates.map((t) => t.name) ?? [];
  const fresh = allTemplates.filter((t) => !usedTemplates.has(t.toLowerCase()));
  const templates = weightedPick(fresh.length >= 3 ? fresh : allTemplates, () => 1, 4, rand);

  const motions = weightedPick(EMOJI_MOTIONS, (m) => (usedMotions.has(m) ? 0.2 : 1), 3, rand);
  return { types, templates, motions };
}

/** Normalised words, for matching a gag's trigger phrase to the script and its spoken words. */
const norm = (w: string) => w.toLowerCase().replace(/[^a-z0-9]/g, "");
const tokens = (s: string) => s.split(/\s+/).map(norm).filter(Boolean);

/** Index of the word where `phrase` starts in `words` (spoken words or the script), or -1. */
export function findPhrase(words: string[], phrase: string): number {
  const ws = words.map(norm);
  const ps = tokens(phrase);
  if (!ps.length) return -1;
  outer: for (let i = 0; i + ps.length <= ws.length; i++) {
    for (let k = 0; k < ps.length; k++) if (ws[i + k] !== ps[k]) continue outer;
    return i;
  }
  return -1;
}

/** The model's gags, kept when they have the right shape; the rest become problems to fix. */
export function parseGags(raw: unknown): { gags: Gag[]; problems: string[] } {
  if (raw === undefined || raw === null) return { gags: [], problems: [] };
  if (!Array.isArray(raw)) return { gags: [], problems: [`"gags" must be an array.`] };
  const gags: Gag[] = [];
  const problems: string[] = [];
  raw.forEach((g, i) => {
    // Fetched fields are never the model's to set.
    const { file: _f, series: _s, credit: _c, width: _w, height: _h, layout: _l, ...rest } = (g ?? {}) as Record<string, unknown>;
    const r = GagSchema.safeParse(rest);
    if (r.success) gags.push(r.data);
    else problems.push(`gags[${i}] is not valid (${r.error.issues.map((x) => `${x.path.join(".") || "type"}: ${x.message}`).join("; ")}); use one of the shapes shown.`);
  });
  return { gags, problems };
}

const isEmoji = (s: string) => /^\p{Extended_Pictographic}/u.test(s.trim()) && [...s.trim()].length <= 8;

/**
 * Everything wrong with a draft's gags, as instructions the model can act on. `lateFrom` is the
 * word where the builder part starts: the builder card and end card only take an emoji that stays
 * at the edges (EDGE_MOTIONS), since anything else would cover the builder's face or the link.
 * With a `menu`, only its types, templates and motions are allowed.
 */
export function checkGags(gags: Gag[], script: string, ctx: { style: string; material: HumorMaterial | null; lateFrom?: number; menu?: GagMenu | undefined }): string[] {
  const problems: string[] = [];
  if (ctx.style === "straight") {
    if (gags.length) problems.push(`This script has no gimmick: leave "gags" empty ([]).`);
    return problems;
  }
  if (!gags.length) problems.push(`Add 1 to ${MAX_GAGS} "gags": the joke visuals for the funny lines.`);
  if (gags.length > MAX_GAGS) problems.push(`Use at most ${MAX_GAGS} gags (you wrote ${gags.length}).`);
  const menu = ctx.menu;
  const types = gags.map((g) => g.type);
  for (const t of new Set(types)) if (types.filter((x) => x === t).length > 1) problems.push(`Use each gag type once at most: you used "${t}" ${types.filter((x) => x === t).length} times. Swap one for another type from the list.`);
  const words = script.split(/\s+/);
  const starts: number[] = [];
  gags.forEach((g, i) => {
    if (menu && !menu.types.includes(g.type)) problems.push(`gags[${i}] is a "${g.type}" gag, which this reel can't use; pick from: ${menu.types.join(", ")}.`);
    const n = tokens(g.at).length;
    const where = findPhrase(words, g.at);
    if (n < LIMITS.at[0] || n > LIMITS.at[1]) problems.push(`gags[${i}].at "${g.at}" must be ${LIMITS.at[0]}-${LIMITS.at[1]} words copied from the voice-over.`);
    else if (where < 0) problems.push(`gags[${i}].at "${g.at}" is not in the voice-over word for word; copy the exact words where the gag should appear.`);
    else if (starts.some((s) => Math.abs(s - where) < 5)) problems.push(`gags[${i}] starts too close to another gag; give each gag its own sentence.`);
    if (where >= 0) starts.push(where);
    if (where >= 0 && ctx.lateFrom !== undefined && where >= ctx.lateFrom && !(g.type === "emoji" && EDGE_MOTIONS.includes(g.motion))) {
      problems.push(`gags[${i}] is in the builder or cta part, where only an "emoji" gag with motion ${EDGE_MOTIONS.join(" / ")} fits (anything else covers the builder's photo or the link). Move it to a sentence in the hook, features or what part, or drop it: a gag at the end is optional.`);
    }
    const long = (field: string, text: string | undefined, max: number) => {
      if (text && text.length > max) problems.push(`gags[${i}].${field} is ${text.length} characters; keep it under ${max}.`);
    };
    switch (g.type) {
      case "emoji":
        if (!isEmoji(g.emoji)) problems.push(`gags[${i}].emoji must be one emoji character, like "🚀".`);
        if (menu && !menu.motions.includes(g.motion)) problems.push(`gags[${i}].motion "${g.motion}" isn't available for this reel; use ${menu.motions.join(", ")}.`);
        break;
      case "meme": {
        long("caption", g.caption, LIMITS.caption);
        const t = ctx.material?.memeTemplates.find((x) => x.name.toLowerCase() === g.template.toLowerCase());
        if (!t || (menu && !menu.templates.some((n) => n.toLowerCase() === g.template.toLowerCase()))) {
          problems.push(`gags[${i}].template "${g.template}" is not one of this reel's templates; pick one of: ${(menu?.templates ?? ctx.material?.memeTemplates.map((x) => x.name) ?? []).join(", ")}.`);
          break;
        }
        if (t.layout) {
          if (g.labels?.length !== t.layout.rows) problems.push(`gags[${i}]: "${t.name}" needs exactly ${t.layout.rows} "labels", one per panel from top to bottom.`);
          for (const l of g.labels ?? []) long("labels", l, LIMITS.label + 10);
        } else if (!g.caption?.trim()) problems.push(`gags[${i}]: "${t.name}" needs a "caption" (the line above the picture).`);
        break;
      }
      case "photo":
        long("caption", g.caption, LIMITS.caption);
        if (g.query.split(/\s+/).length > 5) problems.push(`gags[${i}].query should be 1-5 words naming a famous person, place or thing.`);
        break;
      case "chart":
        long("label", g.label, LIMITS.label);
        if (!/^[A-Z.^]{1,6}$/.test(g.ticker)) problems.push(`gags[${i}].ticker "${g.ticker}" must be a stock ticker like "NVDA".`);
        break;
      case "card":
        long("title", g.title, LIMITS.title);
        long("body", g.body, LIMITS.body);
        break;
      case "text":
        if (!g.lines.length || g.lines.length > LIMITS.lines) problems.push(`gags[${i}].lines needs 1-${LIMITS.lines} lines.`);
        for (const l of g.lines) long("lines", l, LIMITS.line);
        break;
      case "stamp":
        long("text", g.text, LIMITS.stamp);
        break;
      case "vs":
        long("nope", g.nope, LIMITS.vs);
        long("yep", g.yep, LIMITS.vs);
        break;
      case "loading":
        long("label", g.label, LIMITS.label);
        break;
      case "zoom":
        long("text", g.text, 14);
        break;
    }
  });
  return problems;
}

/** Twemoji file name for an emoji: code points in hex, with the variation selector dropped unless it's a ZWJ sequence. */
export function twemojiName(emoji: string): string {
  const cps = [...emoji.trim()].map((c) => c.codePointAt(0)!.toString(16));
  return (emoji.includes("‍") ? cps : cps.filter((c) => c !== "fe0f")).join("-");
}

async function download(url: string, dest: string): Promise<void> {
  if (await exists(dest)) return;
  const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  await writeFileAtomic(dest, Buffer.from(await res.arrayBuffer()));
}

interface CommonsPhoto {
  url: string;
  width: number;
  height: number;
  credit: string;
}

/** The first freely licensed photo on Wikimedia Commons for `query` (CC or public domain). */
async function commonsPhoto(query: string): Promise<CommonsPhoto | null> {
  const api = `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=8&gsrsearch=${encodeURIComponent(`${query} filetype:bitmap`)}&prop=imageinfo&iiprop=url|mime|extmetadata&iiurlwidth=900`;
  const res = await fetch(api, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  const json = (await res.json()) as {
    query?: { pages: Record<string, { index: number; imageinfo?: Array<{ thumburl: string; thumbwidth: number; thumbheight: number; mime: string; extmetadata?: Record<string, { value: string }> }> }> };
  };
  const pages = Object.values(json.query?.pages ?? {}).sort((a, b) => a.index - b.index);
  const strip = (s: string | undefined) => (s ?? "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  for (const p of pages) {
    const ii = p.imageinfo?.[0];
    if (!ii || !/^image\/(jpeg|png)$/.test(ii.mime)) continue;
    const license = strip(ii.extmetadata?.LicenseShortName?.value);
    if (!/^(CC|Public domain|PD)/i.test(license)) continue;
    const artist = strip(ii.extmetadata?.Artist?.value).slice(0, 40);
    return { url: ii.thumburl, width: ii.thumbwidth, height: ii.thumbheight, credit: `${artist ? `${artist}, ` : ""}${license}, Wikimedia Commons` };
  }
  return null;
}

/**
 * Fetch what each gag shows into reels/<slug>/assets/gags/ and fill in its file/series/credit.
 * A gag whose picture or prices can't be fetched is dropped (with a warning), never the reel.
 */
export async function resolveGags(slug: string, gags: Gag[], material: HumorMaterial | null): Promise<Gag[]> {
  const dir = path.join(paths.reel(slug), "assets", "gags");
  const rel = (f: string) => `assets/gags/${f}`;
  const out: Gag[] = [];
  for (const g of gags) {
    try {
      switch (g.type) {
        case "emoji": {
          const name = twemojiName(g.emoji);
          await download(`https://cdn.jsdelivr.net/gh/jdecked/twemoji@latest/assets/svg/${name}.svg`, path.join(dir, `emoji-${name}.svg`));
          out.push({ ...g, file: rel(`emoji-${name}.svg`) });
          break;
        }
        case "meme": {
          const t = material?.memeTemplates.find((x) => x.name.toLowerCase() === g.template.toLowerCase());
          if (!t) throw new Error(`template "${g.template}" not found`);
          const f = `meme-${hash(t.url)}${path.extname(new URL(t.url).pathname) || ".jpg"}`;
          await download(t.url, path.join(dir, f));
          out.push({ ...g, file: rel(f), width: t.width, height: t.height, ...(t.layout ? { layout: t.layout } : {}) });
          break;
        }
        case "photo": {
          const p = await commonsPhoto(g.query);
          if (!p) throw new Error(`no freely licensed photo for "${g.query}"`);
          const f = `photo-${hash(p.url)}${path.extname(new URL(p.url).pathname) || ".jpg"}`;
          await download(p.url, path.join(dir, f));
          out.push({ ...g, file: rel(f), credit: p.credit, width: p.width, height: p.height });
          break;
        }
        case "chart": {
          const s = await stockSeries(g.ticker, g.range);
          if (s.length < 3) throw new Error(`only ${s.length} prices for ${g.ticker}`);
          out.push({ ...g, series: s.map((p) => Math.round(p.close * 100) / 100) });
          break;
        }
        default:
          out.push(g);
      }
    } catch (err) {
      log.warn(`gag at "${g.at}" (${g.type}) dropped: ${(err as Error).message}`);
    }
  }
  return out;
}

/** How each gag type is written, for the prompt. Placeholders only: the model writes its own text. */
function shapeOf(type: GagType, menu: GagMenu, material: HumorMaterial | null): string {
  switch (type) {
    case "emoji":
      return `{"type": "emoji", "at": "...", "emoji": "<one emoji that fits the line>", "motion": ${menu.motions.map((m) => `"${m}"`).join(" | ")}}   (one big emoji${menu.motions.includes("rain") ? `; "rain" fills the screen with it` : ""}${menu.motions.includes("burst") ? `; "burst" explodes a handful out from the middle` : ""}${menu.motions.includes("flyby") ? `; "flyby" zooms one across the screen` : ""})`;
    case "meme": {
      const ts = menu.templates.map((n) => material?.memeTemplates.find((t) => t.name === n)).filter((t) => t !== undefined);
      const reaction = ts.filter((t) => !t.layout).map((t) => `"${t.name}"`);
      const labelled = ts.filter((t) => t.layout).map((t) => `"${t.name}" (${t.layout!.rows} labels)`);
      return [
        reaction.length ? `{"type": "meme", "at": "...", "template": ${reaction.join(" | ")}, "caption": "..."}   (the meme picture with your caption above it, under ${LIMITS.caption} characters)` : "",
        labelled.length ? `{"type": "meme", "at": "...", "template": ${labelled.join(" | ")}, "labels": ["...", "..."]}   (short labels drawn into its blank panels, top to bottom)` : "",
      ]
        .filter(Boolean)
        .join("\n  ");
    }
    case "photo":
      return `{"type": "photo", "at": "...", "query": "<1-5 words>", "caption": "..."}   (a real photo of a famous person, place or thing named in the voice-over; never a private person)`;
    case "chart":
      return `{"type": "chart", "at": "...", "ticker": "<ticker from the stock data>", "range": "1mo" | "6mo" | "1y" | "2y" | "5y", "label": "..."}   (that stock's live price line, label under ${LIMITS.label} characters)`;
    case "card":
      return `{"type": "card", "at": "...", "kind": "notification" | "headline", "title": "...", "body": "..."}   (a phone notification roasting the viewer, or a news headline card with a real headline from the material)`;
    case "text":
      return `{"type": "text", "at": "...", "lines": ["...", "..."]}   (a text meme in a known format like "Nobody: / Me: ...", "POV: ...", "Me: / Also me: ...", up to ${LIMITS.lines} lines of ${LIMITS.line} characters)`;
    case "stamp":
      return `{"type": "stamp", "at": "...", "text": "..."}   (a red rubber stamp slammed on screen, 1-3 words like a verdict, under ${LIMITS.stamp} characters)`;
    case "vs":
      return `{"type": "vs", "at": "...", "nope": "...", "yep": "..."}   (a two-sided card: the bad option with a red cross next to the good one with a green tick, each under ${LIMITS.vs} characters)`;
    case "loading":
      return `{"type": "loading", "at": "...", "label": "...", "percent": <0-100>}   (a progress bar that crawls and gets stuck at that percent, like "Downloading motivation" at 3)`;
    case "zoom":
      return `{"type": "zoom", "at": "...", "text": "..."}   (the camera punches in on the video with a shake, for a dramatic beat; optional one-word reaction like "bruh")`;
  }
}

/** Prompt text: what gags are, and the shapes this reel's menu allows. */
export function gagGuide(material: HumorMaterial | null, menu: GagMenu): string {
  const late = menu.types.includes("emoji") && menu.motions.some((m) => EDGE_MOTIONS.includes(m));
  return `"gags": 1 to ${MAX_GAGS} joke visuals that pop up over the video for the funny lines. Each one appears when the words in "at" are spoken (copy ${LIMITS.at[0]}-${LIMITS.at[1]} words from the voice-over exactly) and stays about 2.5 seconds, so give each its own sentence. Use each type once at most, only from this reel's list below, and write your own text for every field. Put gags in the hook, features or what parts${late ? `; in the builder and cta parts only an emoji with motion ${menu.motions.filter((m) => EDGE_MOTIONS.includes(m)).join(" or ")} fits, and it is optional` : `; the builder and cta parts get none`}. This reel's gag types:
  ${menu.types.map((t) => shapeOf(t, menu, material)).join("\n  ")}`;
}
