import path from "node:path";
import { readJson, writeJson } from "../lib/cache.js";
import { getLastCommitDate, getReadme, getRepo, getUser, parseRepoRef, slugFor } from "../github/client.js";
import { log, UserError } from "../lib/log.js";
import { paths } from "../lib/paths.js";
import { collectMedia, downloadAvatar } from "../extract/media.js";
import { parseReadme, type ReadmeBlock } from "../extract/readme.js";
import { extractTerminal } from "../extract/terminal.js";
import { decideTier, usableHomepage, type Tier } from "../extract/tier.js";
import { recordSite } from "../extract/site.js";
import { SITE_MEDIA_ID } from "../render/props.js";
import { normalizeHomepage } from "../extract/urls.js";
import { readSpecIfValid, writeSpec } from "../spec/io.js";
import type { Spec, SpecReadmeBlock } from "../spec/schema.js";

export interface InitOptions {
  tier?: Tier | undefined;
  /** Overwrite hand-written fields of an existing spec. */
  force?: boolean | undefined;
}

export interface InitResult {
  slug: string;
  spec: Spec;
  /** False for tier E: nothing is written. */
  written: boolean;
  /** True when hand-written fields from an existing spec were kept. */
  preservedHandFields: boolean;
}

interface AutoSnapshot {
  highlights: string[];
  terminalCommands: NonNullable<Spec["terminal"]>["commands"];
  roles: Record<string, Spec["media"][number]["role"]>;
}

/** Keep the existing value only if it differs from what init generated last time (i.e. you edited it). */
function keepIfEdited<T>(existing: T | undefined, prevAuto: T | undefined, fresh: T): T {
  if (existing === undefined || prevAuto === undefined) return fresh;
  return JSON.stringify(existing) !== JSON.stringify(prevAuto) ? existing : fresh;
}

/** Each group yields at most one highlight; within a group, earlier patterns win. */
const HIGHLIGHT_GROUPS: RegExp[][] = [
  [/\b(features?|highlights?)\b/i, /\b(why|what it does|what is|overview|elevator pitch|about)\b/i],
  [/\b(usage|how to use|examples?)\b/i, /\b(getting started|quick ?start|demo|tutorial)\b/i],
  [/\b(install(ation)?|setup|download)\b/i],
];

/** Pick up to 3 headings for the README scene to zoom into: features, usage, install. */
function pickHighlights(blocks: ReadmeBlock[]): string[] {
  const headings = blocks.filter((b): b is Extract<ReadmeBlock, { type: "heading" }> => b.type === "heading").map((b) => b.text);
  const out: string[] = [];
  for (const group of HIGHLIGHT_GROUPS) {
    for (const re of group) {
      const h = headings.find((x) => re.test(x) && !out.includes(x));
      if (h) {
        out.push(h);
        break;
      }
    }
  }
  return out;
}

/**
 * The `reel init` pipeline as a plain function: repo ref in, spec out. Future sourcing/scoring
 * steps can call this directly for every candidate repo.
 */
export async function initReel(repoUrl: string, opts: InitOptions = {}): Promise<InitResult> {
  const ref = parseRepoRef(repoUrl);
  const slug = slugFor(ref);
  const reelDir = paths.reel(slug);

  log.step(`Fetching ${ref.owner}/${ref.repo} from GitHub`);
  const { repo, meta: repoMeta } = await getRepo(ref);
  (repoMeta.cached ? log.cached : log.ok)(`repo: ${repo.full_name} ★${repo.stargazers_count.toLocaleString()} ${repo.language ?? ""}`);
  const { user, meta: userMeta } = await getUser(repo.owner.login);
  (userMeta.cached ? log.cached : log.ok)(`owner: ${user.name ?? user.login} (@${user.login}, ${user.type})`);
  const lastCommitAt = await getLastCommitDate(ref, repo.default_branch);
  log.ok(`last commit: ${lastCommitAt?.slice(0, 10) ?? "unknown"}`);
  const readme = await getReadme(ref);
  if (!readme) throw new UserError(`${repo.full_name} has no README.`, "Tier E: nothing to show in a reel.");
  (readme.meta.cached ? log.cached : log.ok)(`README: ${readme.path} (${Math.round(readme.markdown.length / 1024)} KB)`);

  log.step("Parsing README");
  const parsed = parseReadme(readme.markdown, { ...ref, branch: repo.default_branch, readmePath: readme.path });
  log.ok(`${parsed.media.length} media references, ${parsed.codeBlocks.length} code blocks, ${parsed.headings.length} headings`);

  log.step("Collecting media");
  const media = await collectMedia(parsed.media, reelDir, (m) => log.info(m));
  log.ok(`kept ${media.kept.length}, filtered ${media.filtered.length}`);

  log.step("Choosing visual tier");
  const topics = repo.topics ?? [];
  const terminal = extractTerminal(parsed.codeBlocks, repo.name, topics);
  const homepage = normalizeHomepage(repo.homepage);
  const readmeTextBlocks = parsed.blocks.filter((b) => b.type === "paragraph" || b.type === "list" || b.type === "code").length;
  const tierInput = { terminal, description: repo.description, readmeTextBlocks };
  let tier = decideTier({ ...tierInput, media: media.kept, homepage, override: opts.tier });
  log.ok(`Tier ${tier.chosen}: ${tier.reason}`);
  const warnings = [...media.warnings];

  // Tier C: record a scroll of the live site; it becomes the hook/demo clip.
  let siteRecording: string | null = null;
  const siteUrl = usableHomepage(homepage);
  if (tier.chosen === "C" && siteUrl) {
    log.step(`Recording ${siteUrl} (Tier C)`);
    try {
      const rec = await recordSite(siteUrl, reelDir, (m) => log.info(m));
      (rec.cached ? log.cached : log.ok)(`assets/site.mp4 (${rec.width}x${rec.height}, ${rec.duration.toFixed(1)}s)`);
      siteRecording = "assets/site.mp4";
      media.kept.push({
        id: SITE_MEDIA_ID,
        role: "hook",
        kind: "video",
        file: siteRecording,
        sourceUrl: siteUrl,
        width: rec.width,
        height: rec.height,
        duration: Number(rec.duration.toFixed(2)),
        sourceDuration: Number(rec.duration.toFixed(2)),
        alt: "Live site scroll",
        section: null,
        readmeOrder: -1,
      });
    } catch (err) {
      warnings.push(`Site recording failed (${(err as Error).message}); falling back from tier C.`);
      tier = decideTier({ ...tierInput, media: media.kept, homepage: null, override: opts.tier === "C" ? undefined : opts.tier });
      log.warn(`Falling back to Tier ${tier.chosen}: ${tier.reason}`);
    }
  }
  if (repo.archived) warnings.push("Repo is archived.");
  if (repo.fork) warnings.push("Repo is a fork.");
  if (lastCommitAt && Date.now() - Date.parse(lastCommitAt) > 365 * 24 * 3600 * 1000) warnings.push(`No commits in over a year (last: ${lastCommitAt.slice(0, 10)}).`);
  if (!repo.description) warnings.push("Repo has no description.");
  if (!parsed.intro) warnings.push("Could not find an intro paragraph in the README.");
  const hookMedia = media.kept.find((m) => m.role === "hook");
  if (hookMedia && hookMedia.duration < 3) warnings.push(`Hook video is only ${hookMedia.duration}s; it will loop.`);
  if (tier.chosen === "B" && media.kept.filter((m) => m.role === "screenshot").length === 1) warnings.push("Only 1 screenshot; the demo scene will reuse it.");
  const failedDownloads = media.filtered.filter((f) => f.reason.startsWith("download failed")).length;
  if (failedDownloads) warnings.push(`${failedDownloads} media download(s) failed.`);

  const orderToId = new Map<number, string>(media.kept.map((m) => [m.readmeOrder, m.id]));
  const blocks: SpecReadmeBlock[] = parsed.blocks.map((b) => (b.type === "media" ? { type: "media", mediaId: orderToId.get(b.refOrder) ?? null } : b));

  const now = new Date().toISOString();
  const existing = await readSpecIfValid(slug);
  const keepHand = Boolean(existing) && !opts.force;

  // Snapshot of what init generates for the editable fields, so a re-run can tell your edits from stale auto values.
  const autoFile = path.join(reelDir, ".auto.json");
  const prevAuto = await readJson<AutoSnapshot>(autoFile);
  const auto: AutoSnapshot = {
    highlights: pickHighlights(parsed.blocks),
    terminalCommands: terminal.commands,
    roles: Object.fromEntries(media.kept.map((m) => [m.sourceUrl, m.role])),
  };

  const site = usableHomepage(homepage);
  let avatarFile: string | null = null;
  if (tier.chosen !== "E") {
    log.step("Downloading builder avatar");
    avatarFile = await downloadAvatar(user.avatar_url, reelDir);
    if (avatarFile) log.ok(avatarFile);
    else warnings.push("Could not download the owner's avatar.");
  }

  const spec: Spec = {
    _todo: `Fill in hook, captionBeats (2-3 lines) and voiceoverScript (60-85 words), then run: pnpm reel render ${slug}`,
    hook: keepHand ? existing!.hook : "",
    captionBeats: keepHand ? existing!.captionBeats : [],
    voiceoverScript: keepHand ? existing!.voiceoverScript : "",
    ...(keepHand && existing!.voice ? { voice: existing!.voice } : {}),
    ...(keepHand && existing!.ttsProvider ? { ttsProvider: existing!.ttsProvider } : {}),
    ...(keepHand && existing!.voiceSpeed ? { voiceSpeed: existing!.voiceSpeed } : {}),
    ...(keepHand && existing!.pronunciations ? { pronunciations: existing!.pronunciations } : {}),
    ...(keepHand && existing!.music ? { music: existing!.music } : {}),
    ...(keepHand && existing!.post ? { post: existing!.post } : {}),
    version: 1,
    slug,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    repo: {
      owner: repo.owner.login,
      name: repo.name,
      fullName: repo.full_name,
      url: repo.html_url,
      description: repo.description,
      stars: repo.stargazers_count,
      forks: repo.forks_count,
      language: repo.language,
      topics,
      homepage,
      defaultBranch: repo.default_branch,
      license: repo.license?.spdx_id && repo.license.spdx_id !== "NOASSERTION" ? repo.license.spdx_id : null,
      lastCommitAt,
      archived: repo.archived,
      readmePath: readme.path,
    },
    owner: {
      login: user.login,
      name: user.name,
      type: user.type,
      url: user.html_url,
      avatarUrl: user.avatar_url,
      avatarFile,
      twitter: user.twitter_username ?? null,
    },
    tier,
    media: media.kept.map((m) => {
      // Keep a role you changed by hand (e.g. picked a different hook video), matched by source URL.
      const before = keepHand ? existing!.media.find((e) => e.sourceUrl === m.sourceUrl) : undefined;
      const prevRole = prevAuto?.roles[m.sourceUrl];
      return before && prevRole && before.role !== prevRole ? { ...m, role: before.role } : m;
    }),
    filtered: media.filtered,
    readme: {
      intro: parsed.intro,
      highlights: keepIfEdited(keepHand ? existing!.readme.highlights : undefined, prevAuto?.highlights, auto.highlights),
      blocks,
    },
    // Always present (even empty) so commands can be added by hand for a forced Tier D.
    terminal: { commands: keepIfEdited(keepHand ? existing!.terminal?.commands : undefined, prevAuto?.terminalCommands, auto.terminalCommands), binaries: terminal.binaries, cliSignals: terminal.cliSignals },
    site: site ? { url: site, recording: siteRecording } : null,
    warnings,
  };

  if (tier.chosen === "E") return { slug, spec, written: false, preservedHandFields: false };

  log.step("Writing spec");
  await writeSpec(spec);
  await writeJson(autoFile, auto);
  log.ok(`reels/${slug}/spec.json`);
  return { slug, spec, written: true, preservedHandFields: keepHand && Boolean(existing!.hook || existing!.voiceoverScript) };
}
