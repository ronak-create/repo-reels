import path from "node:path";
import { readdir, rm } from "node:fs/promises";
import { preFilterReason } from "../extract/media.js";
import { parseReadme } from "../extract/readme.js";
import org from "../../org.config.json";
import { getReadme, searchRepos, slugFor } from "../github/client.js";
import type { GhRepo } from "../github/types.js";
import { exists, readJson, writeJson } from "../lib/cache.js";
import { log } from "../lib/log.js";
import { paths } from "../lib/paths.js";
import { makeReel } from "../pipeline/makeReel.js";
import { PUBLISHERS, readPublished } from "../publish/index.js";
import type { QueueFile } from "../queue/schedule.js";

/**
 * The reel stack: repos found automatically (`reel discover`), made into reels ahead of time
 * (`reel batch`, and the bot's daily refill), then dripped into #review-queue a few a day by the bot,
 * so there's always something to approve without anyone picking repos by hand.
 * State: data/stack.json (committed: which repos were found, made, skipped and why). Whether a made
 * reel was posted for review or published is read from its own review.json / published.json.
 */

export const stackConfig = {
  /** The bot keeps this many reels waiting in #review-queue (topped up once a day). */
  reviewTarget: 4,
  /** Local hour after which the day's top-up happens (also at start-up if it was missed). */
  dripHour: 9,
  /** The bot makes more reels when fewer than this many are made and not yet posted... */
  readyMin: 12,
  /** ...but at most this many a day (free script-writing limits, and this computer's CPU). */
  refillPerDay: 5,
  /**
   * New reels are made only once the publishing queue has less than this many days left, so each
   * one is made a couple of days before it posts.
   */
  makeWhenQueueDaysBelow: 2,
} as const;

/**
 * Days until the publishing queue's last waiting reel posts (0 when nothing is waiting), from the
 * local copy of schedule.json (`reel queue pull` brings it up to date).
 */
export async function queueDaysLeft(now = new Date()): Promise<number> {
  const q = await readJson<QueueFile>(path.join(paths.queue, "schedule.json"));
  const last = Math.max(0, ...(q?.items ?? []).filter((i) => !i.doneAt && !i.gaveUpAt).map((i) => Date.parse(i.at)));
  return Math.max(0, (last - now.getTime()) / 86_400_000);
}

/** Whether the queue is running low enough to make new reels now, and how many days it has left. */
export async function queueNeedsReels(now = new Date()): Promise<{ need: boolean; daysLeft: number }> {
  const daysLeft = await queueDaysLeft(now);
  return { need: daysLeft < stackConfig.makeWhenQueueDaysBelow, daysLeft };
}

export type Visuals = "video" | "images" | "none";

export interface StackEntry {
  /** owner/name */
  repo: string;
  url: string;
  stars: number;
  language: string | null;
  /** The search topic that found it (keeps the feed varied). */
  topic: string;
  band?: Band;
  visuals: Visuals;
  /** Who it's for (see audienceFit); entries from before it existed count as "neutral". */
  fit?: Fit;
  score: number;
  foundAt: string;
  status: "new" | "made" | "skipped" | "failed";
  note?: string;
  madeAt?: string;
}

interface StackFile {
  entries: StackEntry[];
}

const STACK_FILE = path.join(paths.root, "data", "stack.json");
export const readStack = async (): Promise<StackEntry[]> => (await readJson<StackFile>(STACK_FILE))?.entries ?? [];
const writeStack = (entries: StackEntry[]) => writeJson(STACK_FILE, { entries } satisfies StackFile);
export const stackSlug = (e: Pick<StackEntry, "repo">) => slugFor({ owner: e.repo.split("/")[0]!, repo: e.repo.split("/")[1]! });

/** GitHub topics searched, in the order the feed rotates through them. */
const DEFAULT_TOPICS = [
  "cli", "self-hosted", "react", "developer-tools", "rust", "llm", "tui", "productivity", "golang", "automation",
  "git", "python", "privacy", "neovim", "typescript", "database", "macos", "markdown", "docker", "ai-agents",
  "terminal", "nextjs", "security", "linux", "local-first", "devops", "android", "note-taking", "monitoring", "tailwindcss",
  "browser-extension", "api", "game-engine", "testing", "svelte", "home-automation", "flutter", "image-processing", "zig", "pdf",
  "data-visualization", "kubernetes", "windows", "audio", "webgl", "sqlite", "ios", "video", "raspberry-pi", "open-source-alternative",
];
/** org.config.json → stack.topics replaces the built-in list. */
export const TOPICS: string[] = org.stack.topics.length ? org.stack.topics : DEFAULT_TOPICS;

/** Well-known projects get views; smaller gems are the discoveries. The feed alternates them. */
export const BANDS = { known: [15_000, 100_000], gem: [1_000, 15_000] } as const;
export type Band = keyof typeof BANDS;
const MIN_STARS = BANDS.gem[0];
const MAX_STARS = BANDS.known[1];

/** Lists, courses and templates: nothing to demo, and nobody "built" them in the reel's sense. */
const NOT_A_PROJECT = /\b(awesome|curated|list of|roadmap|interview|tutorials?|course|books?|cheat ?sheets?|checklist|learn|learning|resources|collection of|boilerplate|template|starter kit|dotfiles|papers|homework|leetcode)\b/i;
const NOT_A_PROJECT_TOPICS = new Set(["awesome", "awesome-list", "tutorial", "education", "books", "interview", "roadmap", "learning", "dotfiles", "boilerplate", "template", "course", "checklist"]);
/** Crypto and offensive-security tools (platform policy risk on Instagram). */
const OFF_BRAND = /\b(crypto(currency)?|blockchain|bitcoin|ethereum|web3|defi|trading bot|hacking|hacker|pentest(ing)?|penetration test|osint|exploits?|red ?team(ing)?|phishing|malware|keylogger|ddos|stealer|rogue access point)\b/i;
const OFF_BRAND_TOPICS = new Set([
  "crypto", "cryptocurrency", "blockchain", "bitcoin", "ethereum", "web3", "defi", "trading", "hacking", "hacking-tool", "pentesting", "penetration-testing",
  "osint", "exploit", "red-team", "redteaming", "offensive-security", "bug-bounty", "phishing", "malware", "attack", "keylogger", "ddos", "rat",
]);
/** Big companies: "built by Microsoft" isn't the story these reels tell. */
const BIG_ORGS = new Set(["microsoft", "google", "googleapis", "google-research", "facebook", "facebookresearch", "meta-llama", "aws", "awslabs", "amazon", "apple", "alibaba", "tencent", "baidu", "bytedance", "netflix", "ibm", "oracle", "nvidia", "intel", "github", "openai", "anthropics"]);
const CJK = /[぀-ヿ㐀-鿿가-힯]/g;

/** Why a search result is no good from its metadata alone, or null. */
export function rejectReason(r: GhRepo): string | null {
  if (r.archived) return "archived";
  if (r.fork) return "fork";
  if (!r.license) return "no license";
  const desc = r.description?.trim() ?? "";
  if (desc.length < 15) return "no real description";
  if ((desc.match(CJK) ?? []).length > 3) return "description not in English";
  if (BIG_ORGS.has(r.owner.login.toLowerCase())) return "big-company repo";
  if (NOT_A_PROJECT.test(`${r.name.replace(/[-_]/g, " ")} ${desc}`) || (r.topics ?? []).some((t) => NOT_A_PROJECT_TOPICS.has(t))) return "a list/course/template, not a project";
  if (OFF_BRAND.test(desc) || (r.topics ?? []).some((t) => OFF_BRAND_TOPICS.has(t))) return "crypto or offensive security";
  if (r.stargazers_count < MIN_STARS || r.stargazers_count > MAX_STARS) return "star count out of range";
  return null;
}

/** What the README has to show: a video/GIF demo, screenshots, or neither (README tour). */
export function readmeVisuals(markdown: string, ref: { owner: string; repo: string; branch: string; readmePath: string }): Visuals | null {
  if (markdown.length < 1500) return null; // too thin: likely Tier E
  if ((markdown.match(CJK) ?? []).length > markdown.length * 0.05) return null; // not in English
  const media = parseReadme(markdown, ref).media.filter((m) => !preFilterReason(m));
  const isVideo = (u: string, via: string) => via === "html-video" || via === "html-source" || /\.(gif|mp4|webm|mov)(\?|#|$)/i.test(u) || /github\.com\/user-attachments\/assets\/[0-9a-f-]+$/i.test(u);
  if (media.some((m) => isVideo(m.url, m.via))) return "video";
  return media.length ? "images" : "none";
}

/**
 * Who the repo is for. Reels about tools people can install and use today got saved and shared;
 * libraries, SDKs, frameworks and self-hosted infrastructure did worst. "tool" goes first,
 * "plumbing" last.
 */
export type Fit = "tool" | "neutral" | "plumbing";
const PLUMBING = /\b(librar(y|ies)|sdks?|frameworks?|parsers?|bindings|toolkit|component|ui kit|orm|asgi|middleware|replication|key-value store|distributed|registry|linear algebra)\b/i;
const PLUMBING_TOPICS = new Set(["library", "sdk", "framework", "parser", "orm", "component-library", "ui-components"]);
const TOOL = /\b(apps?|application|alternative|desktop|browser extension|extension|self-host(ed|able)|manager|monitor(ing)?|blocker|ad-?free|advertisements|editor|client|dictation|reminder|gui|dashboard|player|reader|tagger|download(er)?|note[- ]taking|password|vpn|firewall|clean(er|up)|debloat|converter|widget|menu bar|launcher|terminal emulator|file manager|screenshots?|screen recorder|clipboard|backups?|bandwidth|network traffic|usb)\b/i;

export function audienceFit(description: string | null, topics: string[] = []): Fit {
  const text = description ?? "";
  if (PLUMBING.test(text) || topics.some((t) => PLUMBING_TOPICS.has(t))) return "plumbing";
  return TOOL.test(text) ? "tool" : "neutral";
}

const VISUAL_WEIGHT: Record<Visuals, number> = { video: 30, images: 20, none: 5 };

export function scoreCandidate(r: GhRepo, visuals: Visuals, now = Date.now()): number {
  const days = (now - Date.parse(r.pushed_at)) / 86_400_000;
  return Number((VISUAL_WEIGHT[visuals] + Math.log10(r.stargazers_count) * 2 + (days < 30 ? 2 : days < 90 ? 1 : 0)).toFixed(2));
}

/**
 * Order new entries for the feed: tools people use before neutral repos before libraries/SDKs
 * (audienceFit), then reels with demo visuals first, and within those the topics take turns (best of
 * each topic first, well-known and gem alternating), so the stack isn't ten Rust CLIs or ten famous
 * repos in a row.
 */
export function feedOrder(entries: StackEntry[]): StackEntry[] {
  const fits: Fit[] = ["tool", "neutral", "plumbing"];
  return fits.flatMap((f) => visualOrder(entries.filter((e) => (e.fit ?? "neutral") === f)));
}

function visualOrder(entries: StackEntry[]): StackEntry[] {
  const key = (e: StackEntry) => `${e.topic}:${e.band ?? "known"}`;
  const rank = (k: string) => TOPICS.indexOf(k.split(":")[0]!) * 2 + (k.endsWith(":gem") ? 1 : 0);
  const rotate = (list: StackEntry[]) => {
    const byTopic = new Map<string, StackEntry[]>();
    for (const e of [...list].sort((a, b) => b.score - a.score)) byTopic.set(key(e), [...(byTopic.get(key(e)) ?? []), e]);
    const order = [...byTopic.keys()].sort((a, b) => rank(a) - rank(b));
    const out: StackEntry[] = [];
    while (out.length < list.length) for (const t of order) { const next = byTopic.get(t)!.shift(); if (next) out.push(next); }
    return out;
  };
  return [...rotate(entries.filter((e) => e.visuals !== "none")), ...rotate(entries.filter((e) => e.visuals === "none"))];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Repos that already have a reel folder (made by hand or by an earlier stack). */
async function existingSlugs(): Promise<Set<string>> {
  const dirs = await readdir(paths.reels, { withFileTypes: true }).catch(() => []);
  return new Set(dirs.filter((d) => d.isDirectory()).map((d) => d.name));
}

/** Search GitHub topic by topic and add the good repos to the stack (existing entries keep their place). */
export async function discover(opts: { perTopic?: number; topics?: string[] } = {}): Promise<{ added: StackEntry[]; total: number }> {
  const perTopic = opts.perTopic ?? 8;
  const since = new Date(Date.now() - 180 * 86_400_000).toISOString().slice(0, 10);
  const stack = await readStack();
  const known = new Set([...stack.map((e) => e.repo.toLowerCase()), ...[...(await existingSlugs())]]);
  const added: StackEntry[] = [];

  for (const topic of opts.topics ?? TOPICS) for (const band of Object.keys(BANDS) as Band[]) {
    const [min, max] = BANDS[band];
    const query = `topic:${topic} stars:${min}..${max} pushed:>${since} archived:false fork:false`;
    // Gems by recent activity: sorted by stars they'd all sit just under the band's top.
    const sort = band === "gem" ? "updated" : "stars";
    let results: GhRepo[];
    try {
      results = await searchRepos(query, { sort });
    } catch (err) {
      log.warn(`${topic}: search failed (${(err as Error).message}); waiting a minute`);
      await sleep(61_000);
      results = await searchRepos(query, { sort }).catch(() => []);
    }
    let kept = 0;
    const want = Math.ceil(perTopic / 2);
    for (const r of results) {
      if (kept >= want) break;
      const key = r.full_name.toLowerCase();
      if (known.has(key) || known.has(slugFor({ owner: r.owner.login, repo: r.name }))) continue;
      known.add(key);
      if (rejectReason(r)) continue;
      const readme = await getReadme({ owner: r.owner.login, repo: r.name }).catch(() => null);
      if (!readme) continue;
      const visuals = readmeVisuals(readme.markdown, { owner: r.owner.login, repo: r.name, branch: r.default_branch, readmePath: readme.path });
      if (!visuals) continue;
      added.push({
        repo: r.full_name,
        url: r.html_url,
        stars: r.stargazers_count,
        language: r.language,
        topic,
        band,
        visuals,
        fit: audienceFit(r.description, r.topics),
        score: scoreCandidate(r, visuals),
        foundAt: new Date().toISOString(),
        status: "new",
      });
      kept++;
    }
    log.ok(`${topic} (${band}): ${kept} added`);
    await sleep(2_100); // search allows 30 requests a minute
  }
  const entries = [...stack, ...feedOrder(added)];
  await writeStack(entries);
  return { added, total: entries.length };
}

/** A free-tier limit or an outage: stop the batch and leave the repo for next time, don't mark it failed. */
export const isTemporary = (msg: string) => /HTTP (429|5\d\d)|rate limit|quota|could not reach|ECONNRESET|ETIMEDOUT|fetch failed/i.test(msg);

export interface BatchResult {
  made: string[];
  skipped: string[];
  failed: string[];
  /** Why the batch stopped early (a limit or outage), if it did. */
  stoppedBy?: string;
}

/** One batch at a time (`reel batch` and the bot's refill would otherwise pick the same repo). */
const LOCK_FILE = path.join(paths.cache, "stack-make.lock");

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Make up to `count` reels from the stack's new entries, in order, without posting them. */
export async function makeFromStack(count: number, onEvent: (msg: string) => void = (m) => log.info(m)): Promise<BatchResult> {
  const lock = await readJson<{ pid: number }>(LOCK_FILE);
  if (lock && lock.pid !== process.pid && alive(lock.pid)) {
    onEvent(`another batch is running (pid ${lock.pid}); leaving it to that one`);
    return { made: [], skipped: [], failed: [], stoppedBy: `another batch is running (pid ${lock.pid})` };
  }
  await writeJson(LOCK_FILE, { pid: process.pid });
  try {
    return await makeBatch(count, onEvent);
  } finally {
    await rm(LOCK_FILE, { force: true });
  }
}

async function makeBatch(count: number, onEvent: (msg: string) => void): Promise<BatchResult> {
  const result: BatchResult = { made: [], skipped: [], failed: [] };
  const entries = await readStack();
  for (const e of entries) {
    if (result.made.length >= count) break;
    if (e.status !== "new") continue;
    const save = async (patch: Partial<StackEntry>) => {
      const fresh = await readStack();
      const i = fresh.findIndex((f) => f.repo === e.repo);
      if (i >= 0) fresh[i] = { ...fresh[i]!, ...patch };
      await writeStack(fresh);
    };
    onEvent(`making ${e.repo} (${result.made.length + 1}/${count})`);
    try {
      const r = await makeReel(e.url);
      if (r.skipped) {
        await save({ status: "skipped", note: r.spec.tier.reason });
        result.skipped.push(e.repo);
        onEvent(`skipped ${e.repo}: ${r.spec.tier.reason}`);
      } else {
        await save({ status: "made", madeAt: new Date().toISOString(), note: `Tier ${r.spec.tier.chosen}, ${r.render!.durationSec.toFixed(1)}s` });
        result.made.push(e.repo);
        onEvent(`made ${e.repo} (Tier ${r.spec.tier.chosen}, ${r.render!.durationSec.toFixed(1)}s)`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (isTemporary(msg)) {
        result.stoppedBy = `${e.repo}: ${msg.split("\n")[0]}`;
        onEvent(`stopping: ${result.stoppedBy}`);
        break;
      }
      await save({ status: "failed", note: msg.split("\n")[0]!.slice(0, 300) });
      result.failed.push(e.repo);
      onEvent(`failed ${e.repo}: ${msg.split("\n")[0]}`);
    }
  }
  return result;
}

interface ReviewFile {
  status: string;
}

/** Reels waiting for a decision in #review-queue. */
export async function waitingForReview(): Promise<string[]> {
  const out: string[] = [];
  for (const slug of await existingSlugs()) {
    const s = await readJson<ReviewFile>(path.join(paths.reel(slug), "review.json"));
    if (s?.status === "pending" || s?.status === "remaking") out.push(slug);
  }
  return out;
}

/** Made by the stack, never posted for review and not published: what the drip posts next, in order. */
export async function readyToPost(): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readStack()) {
    if (e.status !== "made") continue;
    const slug = stackSlug(e);
    if (!(await exists(path.join(paths.reel(slug), "out.mp4")))) continue;
    if (await exists(path.join(paths.reel(slug), "review.json"))) continue;
    // In the publishing queue (src/queue): it goes out from there, not through #review-queue.
    if (await exists(path.join(paths.reel(slug), "scheduled.json"))) continue;
    const published = await readPublished(slug);
    if (PUBLISHERS.some((p) => published[p.id])) continue;
    out.push(slug);
  }
  return out;
}

/** How many to post now to bring #review-queue up to the target. */
export const dripCount = (waiting: number, ready: number, target: number = stackConfig.reviewTarget) => Math.max(0, Math.min(target - waiting, ready));
