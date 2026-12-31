import type { PreparedMedia } from "./media.js";
import type { TerminalInfo } from "./terminal.js";

export type Tier = "A" | "B" | "C" | "D" | "R" | "E";

export const TIER_LABEL: Record<Tier, string> = {
  A: "video/GIF demo",
  B: "screenshots (Ken Burns)",
  C: "live site scroll recording",
  D: "animated terminal",
  R: "README tour",
  E: "README too thin for a reel",
};

/** A README needs at least this many text blocks (paragraphs, lists, code) to carry a README tour. */
export const MIN_README_TEXT_BLOCKS = 3;

/** Descriptions like "Command-line JSON processor" mark a CLI even when the repo has no `cli` topic. */
const CLI_DESCRIPTION = /\b(command[- ]line|cli|terminal)\b/i;

export interface TierDecision {
  chosen: Tier;
  candidates: Tier[];
  reason: string;
  overridden: boolean;
}

/** Homepages that are package registries, social links or the repo itself make a poor "live demo" recording. */
const NOT_A_SITE =
  /(^|\.)(github\.com|npmjs\.com|npmjs\.org|pypi\.org|crates\.io|docs\.rs|pkg\.go\.dev|rubygems\.org|packagist\.org|hub\.docker\.com|nuget\.org|marketplace\.visualstudio\.com|addons\.mozilla\.org|chromewebstore\.google\.com|youtube\.com|youtu\.be|twitter\.com|x\.com|discord\.gg|discord\.com)$/i;

export function usableHomepage(homepage: string | null): string | null {
  if (!homepage) return null;
  try {
    return NOT_A_SITE.test(new URL(homepage).hostname) ? null : homepage;
  } catch {
    return null;
  }
}

/**
 * Pick the visual for a repo, fully automatically: A > B > C > D by material, with the README tour
 * (R) as the fallback whenever there's nothing better, so a repo is only skipped (E) when even its
 * README is too thin to show.
 */
export function decideTier(input: {
  media: PreparedMedia[];
  homepage: string | null;
  terminal: TerminalInfo;
  description?: string | null;
  /** Paragraph, list and code blocks in the README. */
  readmeTextBlocks?: number;
  override?: Tier | undefined;
}): TierDecision {
  const videos = input.media.filter((m) => m.kind === "video");
  const shots = input.media.filter((m) => m.role === "screenshot");
  const site = usableHomepage(input.homepage);
  const t = input.terminal;
  const hasUsage = t.commands.some((c) => c.kind === "usage");
  const descCli = Boolean(input.description && CLI_DESCRIPTION.test(input.description));
  const isCli = t.cliSignals.length > 0 || descCli;
  const cliWhy = [...t.cliSignals, ...(descCli ? [`description "${input.description}"`] : [])].join("; ");
  const textBlocks = input.readmeTextBlocks ?? 0;

  const candidates: Tier[] = [];
  const why: Partial<Record<Tier, string>> = {};
  if (videos.length) {
    candidates.push("A");
    why.A = `${videos.length} video/GIF demo${videos.length > 1 ? "s" : ""} in README`;
  }
  if (shots.length) {
    candidates.push("B");
    why.B = `${shots.length} screenshot${shots.length > 1 ? "s" : ""} in README`;
  }
  if (site) {
    candidates.push("C");
    why.C = `homepage ${site}`;
  }
  // The terminal only shows what the README shows, so it needs real usage examples; install lines alone make a thin demo.
  if (hasUsage) {
    candidates.push("D");
    why.D = `${t.usageCount} usage + ${t.installCount} install commands in README${isCli ? ` (CLI: ${cliWhy})` : ""}`;
  }
  if (textBlocks >= MIN_README_TEXT_BLOCKS) {
    candidates.push("R");
    why.R = `${textBlocks} text blocks in README`;
  }

  if (input.override) {
    const detail = candidates.includes(input.override) ? why[input.override] : "not detected automatically, so it may lack material";
    return { chosen: input.override, candidates, reason: `forced with --tier ${input.override}: ${detail}`, overridden: true };
  }

  if (!candidates.length) {
    return { chosen: "E", candidates: ["E"], reason: `no visuals, no CLI usage examples and only ${textBlocks} README text block${textBlocks === 1 ? "" : "s"}`, overridden: false };
  }

  let chosen = candidates[0]!;
  let reason = `${TIER_LABEL[chosen]}: ${why[chosen]}`;
  // A CLI's homepage is usually docs text, which records poorly: animate its terminal examples, or
  // failing that, tour its README (our own readable card) instead of recording the docs site.
  if (chosen === "C" && isCli) {
    const better = candidates.includes("D") ? "D" : candidates.includes("R") ? "R" : null;
    if (better) {
      chosen = better;
      reason = `${TIER_LABEL[better]}: ${why[better]}. Preferred over C (${why.C}) because this is a CLI tool (${cliWhy}), whose homepage is likely docs rather than a visual demo`;
    }
  }
  return { chosen, candidates, reason, overridden: false };
}
