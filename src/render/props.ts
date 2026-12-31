import path from "node:path";
import { copyFile, link, readdir, rm, stat } from "node:fs/promises";
import type { CaptionsFile } from "../captions/index.js";
import { brand, video } from "../config/brand.js";
import { exists, hash } from "../lib/cache.js";
import { builderDisplayName, keywords } from "../lib/text.js";
import { runOk } from "../lib/exec.js";
import { detectContentBox } from "../media/crop.js";
import { keyOutBackground, probe, richestStart } from "../media/ffmpeg.js";
import { log, UserError } from "../lib/log.js";
import { ensureDir, paths } from "../lib/paths.js";
import type { Spec, SpecMedia, SpecReadmeBlock } from "../spec/schema.js";
import { computeTiming } from "./timing.js";
import type { DemoSegment, GagProp, ReelMedia, ReelProps, ReelTiming } from "./types.js";
import { EDGE_MOTIONS, findPhrase, type EmojiMotion } from "../humor/gags.js";
import type { CaptionWordProp } from "./types.js";

/** How long a gag stays up, unless the next one or the end comes first. */
const GAG_SEC = 2.6;

/**
 * Time each gag to its trigger words in the spoken captions and stage its file. A gag whose words
 * aren't heard, or whose file is missing, is left out with a warning.
 */
async function buildGags(spec: Spec, captions: CaptionWordProp[], timing: ReelTiming, reelDir: string, publicDir: string): Promise<GagProp[]> {
  const words = captions.map((w) => w.text);
  const fps = timing.fps;
  const timed: Array<{ g: NonNullable<Spec["gags"]>[number]; from: number }> = [];
  for (const g of spec.gags ?? []) {
    const i = findPhrase(words, g.at);
    if (i < 0) {
      log.warn(`gag "${g.at}": those words aren't in the spoken captions; left out.`);
      continue;
    }
    timed.push({ g, from: Math.round((captions[i]!.startMs / 1000) * fps) });
  }
  timed.sort((a, b) => a.from - b.from);
  const out: GagProp[] = [];
  for (const [k, { g, from }] of timed.entries()) {
    const next = timed[k + 1]?.from ?? timing.totalFrames;
    const duration = Math.min(Math.round(GAG_SEC * fps), next - from - 2, timing.totalFrames - from);
    if (duration < fps) continue;
    // The builder card and end card show a face and the link: only an emoji rain goes over them.
    const late = from + duration > timing.scenes.builder.from + 6;
    if (late && g.type !== "emoji") {
      log.warn(`gag "${g.at}" (${g.type}) would cover the builder or end card; left out.`);
      continue;
    }
    const edge = (m: EmojiMotion): EmojiMotion => (late && !EDGE_MOTIONS.includes(m) ? "burst" : m);
    const file = "file" in g ? g.file : undefined;
    if ((g.type === "emoji" || g.type === "meme" || g.type === "photo") && !(file && (await exists(path.join(reelDir, file))))) {
      log.warn(`gag "${g.at}" (${g.type}): its picture was never fetched; left out. Re-run: pnpm reel script ${spec.slug} --force`);
      continue;
    }
    if (file) await place(path.join(reelDir, file), path.join(publicDir, file));
    const t = { from, duration };
    switch (g.type) {
      case "emoji":
        out.push({ ...t, type: "emoji", file: g.file!, motion: edge(g.motion) });
        break;
      case "meme":
        out.push({ ...t, type: "meme", file: g.file!, caption: g.caption ?? null, labels: g.labels ?? [], layout: g.layout ?? null, width: g.width ?? 800, height: g.height ?? 800 });
        break;
      case "photo":
        out.push({ ...t, type: "photo", file: g.file!, caption: g.caption ?? null, credit: g.credit ?? "Wikimedia Commons", width: g.width ?? 800, height: g.height ?? 800 });
        break;
      case "chart":
        if (!g.series?.length) {
          log.warn(`gag "${g.at}" (chart): no prices were fetched; left out.`);
          continue;
        }
        out.push({ ...t, type: "chart", ticker: g.ticker, label: g.label, series: g.series });
        break;
      case "card":
        out.push({ ...t, type: "card", kind: g.kind, title: g.title, body: g.body ?? null });
        break;
      case "text":
        out.push({ ...t, type: "text", lines: g.lines });
        break;
      case "stamp":
        out.push({ ...t, type: "stamp", text: g.text });
        break;
      case "vs":
        out.push({ ...t, type: "vs", nope: g.nope, yep: g.yep });
        break;
      case "loading":
        out.push({ ...t, type: "loading", label: g.label, percent: g.percent });
        break;
      case "zoom":
        out.push({ ...t, type: "zoom", text: g.text ?? null });
        break;
    }
    log.info(`gag ${g.type} at ${(from / fps).toFixed(1)}s for ${(duration / fps).toFixed(1)}s ("${g.at}")`);
  }
  return out;
}

const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;


/** Pair each caption beat with the clip whose README section best matches it (then README order). */
export function matchBeatsToMedia(beats: string[], candidates: SpecMedia[]): Array<SpecMedia | null> {
  const used = new Set<string>();
  const scored = beats.map((beat) => {
    const bt = keywords(beat);
    return candidates.map((m) => {
      const mt = keywords(`${m.section ?? ""} ${m.alt}`);
      let score = 0;
      for (const t of bt) if (mt.has(t)) score++;
      return { m, score };
    });
  });
  const out: Array<SpecMedia | null> = beats.map(() => null);
  // Greedy: strongest matches first.
  const pairs = scored.flatMap((row, bi) => row.map((r) => ({ bi, ...r }))).filter((p) => p.score > 0).sort((a, b) => b.score - a.score);
  for (const p of pairs) {
    if (out[p.bi] || used.has(p.m.id)) continue;
    out[p.bi] = p.m;
    used.add(p.m.id);
  }
  // Unmatched beats get the next unused clips in README order (reusing if we run out).
  let k = 0;
  for (let i = 0; i < out.length; i++) {
    if (out[i]) continue;
    const next = candidates.find((m) => !used.has(m.id)) ?? candidates[k++ % Math.max(1, candidates.length)] ?? null;
    if (next) used.add(next.id);
    out[i] = next;
  }
  return out;
}

/** Plain text of a README block (for keyword matching). */
function blockText(b: SpecReadmeBlock): string {
  switch (b.type) {
    case "heading":
    case "paragraph":
    case "quote":
    case "code":
      return b.text;
    case "list":
      return b.items.join(" ");
    case "media":
      return "";
  }
}

/**
 * Tier R: pick the README block each caption beat scrolls to (indices into `blocks`). A beat goes
 * to the section whose heading (weighted double) and body share the most keywords with it; beats
 * with no match take the intro, then the highlighted sections, then other sections, in README order.
 * Every beat gets a different block, and none reuses `avoid` (the block the hook shows) while
 * others are left, so the card keeps moving, unless `avoid` is the only block that matches the beat:
 * then the beat goes back to it (zoomed in and highlighted, so it still moves) rather than to an
 * unrelated section. jq's "Slice & Transform" lives only in its intro.
 */
export function matchBeatsToBlocks(beats: string[], blocks: SpecReadmeBlock[], highlights: string[], avoid: number[] = []): number[] {
  const kw = blocks.map((b) => keywords(blockText(b)));
  const score = (beat: Set<string>, i: number): number => {
    const overlap = (set: Set<string>) => [...beat].filter((t) => set.has(t)).length;
    const b = blocks[i]!;
    if (b.type !== "heading") return overlap(kw[i]!);
    let body = 0;
    for (let j = i + 1; j < blocks.length; j++) {
      const n = blocks[j]!;
      if (n.type === "heading" && n.depth <= b.depth) break;
      body = Math.max(body, overlap(kw[j]!));
    }
    return 2 * overlap(kw[i]!) + body;
  };
  const candidates = blocks.map((b, i) => ({ b, i })).filter(({ b }) => b.type !== "media" && !(b.type === "heading" && b.depth <= 1) && blockText(b).trim()).map(({ i }) => i);
  const intro = blocks.findIndex((b) => b.type === "paragraph");
  const hl = highlights.map((h) => blocks.findIndex((b) => b.type === "heading" && b.text === h)).filter((i) => i >= 0);
  const otherHeadings = candidates.filter((i) => blocks[i]!.type === "heading" && !hl.includes(i));
  const fallback = [...new Set([intro, ...hl, ...otherHeadings, ...candidates].filter((i) => i >= 0))];

  const avoided = new Set<number>(avoid.filter((i) => candidates.length - avoid.length >= beats.length));
  const used = new Set<number>();
  const bestOf = (words: Set<string>, pool: number[]) => pool.map((i) => ({ i, s: score(words, i) })).sort((a, b) => b.s - a.s || a.i - b.i)[0];
  return beats.map((beat) => {
    const words = keywords(beat);
    const best = bestOf(words, candidates.filter((i) => !used.has(i) && !avoided.has(i)));
    const back = bestOf(words, [...avoided].filter((i) => !used.has(i)));
    const pick = best && best.s > 0 ? best.i : back && back.s > 0 ? back.i : (fallback.find((i) => !used.has(i) && !avoided.has(i)) ?? intro);
    used.add(pick);
    return pick;
  });
}

function blockLabel(b: SpecReadmeBlock | undefined): string {
  if (!b) return "(none)";
  const text = blockText(b).replace(/\s+/g, " ").trim();
  return `${b.type} "${text.length > 50 ? `${text.slice(0, 47)}…` : text}"`;
}

/** Hard-link (or copy across drives) a file into the render public dir. */
async function place(src: string, dest: string): Promise<void> {
  await ensureDir(path.dirname(dest));
  await rm(dest, { force: true });
  try {
    await link(src, dest);
  } catch {
    await copyFile(src, dest);
  }
}

async function posterFor(reelDir: string, m: SpecMedia): Promise<string | null> {
  if (m.kind !== "video") return null;
  const rel = `assets/${m.id}.poster.jpg`;
  const out = path.join(reelDir, rel);
  const src = path.join(reelDir, m.file);
  if (!(await exists(out)) || (await stat(out)).mtimeMs < (await stat(src)).mtimeMs) {
    await runOk("ffmpeg", ["-y", "-v", "error", "-ss", String(Math.min(1, m.duration / 2)), "-i", src, "-frames:v", "1", "-q:v", "3", out]);
  }
  return rel;
}

async function pickMusic(spec: Spec): Promise<string | null> {
  if (spec.music === "none") return null;
  const files = (await readdir(paths.music).catch(() => [] as string[])).filter((f) => AUDIO_EXT.test(f)).sort();
  if (spec.music) {
    if (!files.includes(spec.music)) throw new UserError(`spec.music is "${spec.music}" but music/${spec.music} doesn't exist.`, `Available: ${files.join(", ") || "(music/ is empty)"}`);
    return spec.music;
  }
  if (!files.length) return null;
  // Deterministic per reel, so re-renders keep the same track.
  return files[parseInt(hash(spec.slug).slice(0, 8), 16) % files.length]!;
}

/** Media id of a Tier C site recording in spec.media. */
export const SITE_MEDIA_ID = "site";

/**
 * Where each use of a clip starts. A clip used once starts at its first detailed frame (GIF demos
 * often open on an empty screen). A clip used several times (one long demo video, or a site
 * recording) is spread out so every beat shows a different part; a site recording plays on
 * continuously so the scroll keeps moving forward.
 */
async function clipStarts(reelDir: string, tier: string, uses: Array<{ m: SpecMedia | null; len: number }>): Promise<number[]> {
  const out = uses.map(() => 0);
  const byId = new Map<string, number[]>();
  uses.forEach((u, i) => {
    if (u.m?.kind === "video") byId.set(u.m.id, [...(byId.get(u.m.id) ?? []), i]);
  });
  for (const idxs of byId.values()) {
    const m = uses[idxs[0]!]!.m!;
    const file = path.join(reelDir, m.file);
    if (tier === "C") {
      let t = 0;
      for (const i of idxs) {
        out[i] = Number(Math.min(t, Math.max(0, m.duration - uses[i]!.len)).toFixed(2));
        t += uses[i]!.len;
      }
      continue;
    }
    const len = Math.max(...idxs.map((i) => uses[i]!.len));
    const window = Math.max(0, m.duration - len);
    if (idxs.length === 1) {
      out[idxs[0]!] = await richestStart(file, Math.min(4, window));
      continue;
    }
    const first = await richestStart(file, Math.min(4, window / idxs.length));
    idxs.forEach((i, k) => {
      out[i] = Number((k === 0 ? first : first + (k * (window - first)) / (idxs.length - 1)).toFixed(2));
    });
  }
  return out;
}

export interface BuiltProps {
  props: ReelProps;
  /** Staged public dir for the Remotion bundle. */
  publicDir: string;
  music: string | null;
}

/** Turn spec + voice-over + captions into Reel props, and stage every file the template needs. */
export async function buildReelProps(spec: Spec, captions: CaptionsFile, voDurationSec: number, opts: { debugSafeArea?: boolean } = {}): Promise<BuiltProps> {
  if (spec.tier.chosen === "E") throw new UserError("Tier E repos can't be rendered (no usable visuals).");
  const reelDir = paths.reel(spec.slug);
  const publicDir = path.join(paths.cache, "render", spec.slug, "public");
  await rm(publicDir, { recursive: true, force: true });

  // Media (+ posters for videos, used inside the README scene).
  const media: ReelMedia[] = [];
  for (const m of spec.media) {
    const poster = await posterFor(reelDir, m);
    await place(path.join(reelDir, m.file), path.join(publicDir, m.file));
    if (poster) await place(path.join(reelDir, poster), path.join(publicDir, poster));
    // Terminal recordings often fill only part of a wide frame; cropping the empty margins makes the text readable.
    const crop = m.kind === "video" ? await detectContentBox(path.join(reelDir, m.file), m) : null;
    if (crop) log.info(`${m.id}: cropped to content ${crop.w}x${crop.h} of ${m.width}x${m.height}`);
    media.push({ id: m.id, role: m.role, kind: m.kind, file: m.file, width: m.width, height: m.height, duration: m.duration, section: m.section, poster, crop });
  }
  let avatar: string | null = null;
  if (spec.owner.avatarFile && (await exists(path.join(reelDir, spec.owner.avatarFile)))) {
    avatar = spec.owner.avatarFile;
    await place(path.join(reelDir, avatar), path.join(publicDir, avatar));
  }
  await place(path.join(reelDir, "audio", "vo.wav"), path.join(publicDir, "audio", "vo.wav"));

  // Brand: fonts + logo.
  for (const f of await readdir(path.join(paths.brand, "fonts"))) {
    if (f.endsWith(".woff2")) await place(path.join(paths.brand, "fonts", f), path.join(publicDir, "brand", "fonts", f));
  }
  const logoSrc = path.join(paths.brand, brand.logoFile);
  let logo: string | null = null;
  if (await exists(logoSrc)) {
    logo = "brand/logo.png";
    const info = await probe(logoSrc);
    if (/a/.test(info.pixFmt)) {
      await place(logoSrc, path.join(publicDir, logo));
    } else {
      // Opaque export: key out its dark background once (cached by source mtime).
      const keyed = path.join(paths.cache, "brand", `logo-keyed-${(await stat(logoSrc)).mtimeMs}.png`);
      if (!(await exists(keyed))) {
        await ensureDir(path.dirname(keyed));
        await keyOutBackground(logoSrc, keyed, brand.logoBackground);
      }
      await place(keyed, path.join(publicDir, logo));
    }
  } else {
    log.warn(`assets/brand/${brand.logoFile} not found; using a text logo on the end card.`);
  }

  const music = await pickMusic(spec);
  if (music) await place(path.join(paths.music, music), path.join(publicDir, "music", music));

  // Hook + demo visuals per tier.
  const tier = spec.tier.chosen;
  const videos = spec.media.filter((m) => m.kind === "video");
  const shots = spec.media.filter((m) => m.role === "screenshot");
  const largest = (xs: SpecMedia[]) => [...xs].sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? null;
  const explicitHook = spec.media.find((m) => m.role === "hook") ?? null;
  let hookMedia: SpecMedia | null = null;
  let demoPool: SpecMedia[] = [];
  if (tier === "A") {
    hookMedia = explicitHook ?? videos[0] ?? null;
    demoPool = [...videos.filter((m) => m.id !== hookMedia?.id), ...(hookMedia ? [hookMedia] : [])];
  } else if (tier === "B") {
    hookMedia = explicitHook?.kind === "image" ? explicitHook : largest(shots);
    demoPool = shots;
  } else if (tier === "C") {
    hookMedia = spec.media.find((m) => m.id === SITE_MEDIA_ID) ?? null;
    if (!hookMedia) throw new UserError(`Tier C needs a site recording, but reels/${spec.slug} has none.`, `Re-run: pnpm reel init ${spec.repo.url}`);
    demoPool = [hookMedia];
  }
  // Tier D draws a terminal and Tier R the README card instead of media (see below).

  const timing = computeTiming({ voDurationSec, tailSec: video.tailSeconds, fps: video.fps, captions: captions.words });
  const beats = spec.captionBeats.map((b) => b.trim()).filter(Boolean);
  const hookSec = timing.scenes.hook.duration / video.fps;
  const segSec = timing.scenes.demo.duration / video.fps / Math.max(1, beats.length);
  const matched = matchBeatsToMedia(beats, demoPool);
  const starts = await clipStarts(reelDir, tier, [
    { m: hookMedia, len: hookSec },
    ...matched.map((m) => ({ m, len: segSec })),
  ]);
  const hookTrimSec = starts[0]!;

  // Tier D: hook types the most telling command; each beat gets its own command.
  const cmds = spec.terminal?.commands ?? [];
  const usage = cmds.filter((c) => c.kind === "usage");
  const install = cmds.find((c) => c.kind === "install") ?? null;
  const pickCmd = (i: number) => (usage.length ? usage[i % usage.length]! : install);
  const hookCommand = tier === "D" ? (usage[0] ?? install) : null;
  if (tier === "D" && !cmds.length) {
    throw new UserError(`Tier D needs terminal commands, but spec.terminal.commands is empty.`, `Add a few to reels/${spec.slug}/spec.json, e.g. { "cmd": "jq '.name' package.json", "output": ["\\"my-app\\""], "kind": "usage" }`);
  }

  // Tier R: the hook opens on the README intro; each beat scrolls to its best-matching section.
  // The hook shows the top of the README (title + intro, -1 = doc header), so beats move on from the intro.
  const hookReadmeBlock = tier === "R" ? -1 : null;
  const introBlock = spec.readme.blocks.findIndex((b) => b.type === "paragraph");
  const readmeBlocks = tier === "R" ? matchBeatsToBlocks(beats, spec.readme.blocks, spec.readme.highlights, [introBlock]) : [];
  if (tier === "R") beats.forEach((beat, i) => log.info(`beat "${beat}" → README: ${blockLabel(spec.readme.blocks[readmeBlocks[i]!])}`));

  const demo: DemoSegment[] = beats.map((beat, i) => ({
    beat,
    mediaId: matched[i]?.id ?? null,
    trimBeforeSec: starts[i + 1] ?? 0,
    command: tier === "D" ? pickCmd(usage.length > 1 ? i + 1 : i) : null,
    readmeBlock: tier === "R" ? readmeBlocks[i]! : null,
  }));

  const captionWords = captions.words.map((w) => ({ text: w.text, startMs: w.startMs, endMs: w.endMs }));
  const gags = await buildGags(spec, captionWords, timing, reelDir, publicDir);

  const props: ReelProps = {
    timing,
    tier: spec.tier.chosen as ReelProps["tier"],
    hook: spec.hook.trim(),
    hookMediaId: hookMedia?.id ?? null,
    hookTrimSec,
    hookCommand,
    hookReadmeBlock,
    demo,
    repo: {
      name: spec.repo.name,
      fullName: spec.repo.fullName,
      owner: spec.repo.owner,
      description: spec.repo.description,
      stars: spec.repo.stars,
      language: spec.repo.language,
    },
    builder: { name: builderDisplayName(spec.owner.name ?? spec.owner.login), login: spec.owner.login, twitter: spec.owner.twitter, avatar },
    media,
    readme: spec.readme,
    terminal: spec.terminal?.commands ?? null,
    captions: captionWords,
    gags,
    audio: { vo: "audio/vo.wav", music: music ? `music/${music}` : null },
    brand: { logo, fontsDir: "brand/fonts" },
    debugSafeArea: opts.debugSafeArea ?? false,
  };
  return { props, publicDir, music };
}
