import pc from "picocolors";
import { TIER_LABEL, type Tier } from "../../extract/tier.js";
import { log, UserError } from "../../lib/log.js";
import { assertFfmpeg } from "../../media/ffmpeg.js";
import { initReel, type InitResult } from "../../pipeline/initReel.js";

/** `--tier` value → Tier (undefined when not given). */
export function parseTier(value: string | undefined): Tier | undefined {
  if (value === undefined) return undefined;
  const t = String(value).toUpperCase();
  if (!["A", "B", "C", "D", "R"].includes(t)) throw new UserError(`--tier must be one of A, B, C, D, R (got "${value}").`);
  return t as Tier;
}

export async function initCommand(repoUrl: string, opts: { tier?: string; force?: boolean }): Promise<void> {
  const tier = parseTier(opts.tier);
  await assertFfmpeg();
  const result = await initReel(repoUrl, { tier, force: opts.force });
  printSummary(result);
  if (!result.written) process.exitCode = 2;
}

function printSummary({ slug, spec, written, preservedHandFields }: InitResult): void {
  const { repo, owner, tier, media, filtered, warnings } = spec;
  log.heading(`${repo.fullName}`);
  console.log(` ${repo.description ?? pc.dim("(no description)")}`);
  console.log(pc.dim(` ★ ${repo.stars.toLocaleString()} · ${repo.language ?? "?"} · ${repo.license ?? "no license"} · last commit ${repo.lastCommitAt?.slice(0, 10) ?? "?"}`));
  if (repo.topics.length) console.log(pc.dim(` topics: ${repo.topics.join(", ")}`));
  if (repo.homepage) console.log(pc.dim(` homepage: ${repo.homepage}`));

  const tierColor = tier.chosen === "E" ? pc.red : pc.green;
  console.log(`\n ${pc.bold("Tier")} ${tierColor(pc.bold(tier.chosen))} ${pc.bold(TIER_LABEL[tier.chosen])}`);
  console.log(`   ${tier.reason}`);
  console.log(pc.dim(`   candidates: ${tier.candidates.join(", ")}`));

  console.log(`\n ${pc.bold(`Media kept (${media.length})`)}`);
  if (!media.length) console.log(pc.dim("   none"));
  for (const m of media) {
    const dur = m.kind === "video" ? ` ${m.duration}s${m.sourceDuration > m.duration + 0.5 ? pc.dim(` (of ${m.sourceDuration}s)`) : ""}` : "";
    const where = m.section ? pc.dim(` [${m.section}]`) : pc.dim(" [header]");
    console.log(`   ${pc.cyan(m.role.padEnd(10))} ${m.file.padEnd(22)} ${`${m.width}x${m.height}`.padEnd(10)}${dur}${where}`);
    console.log(pc.dim(`              ← ${m.sourceUrl}`));
  }

  console.log(`\n ${pc.bold(`Filtered out (${filtered.length})`)}`);
  const groups = new Map<string, string[]>();
  for (const f of filtered) {
    const key = f.reason.replace(/\s*\([^)]*\)\s*$/, "");
    groups.set(key, [...(groups.get(key) ?? []), `${f.url}${key !== f.reason ? pc.dim(`  ${f.reason.slice(key.length).trim()}`) : ""}`]);
  }
  for (const [reason, urls] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`   ${pc.yellow(String(urls.length).padStart(3))} × ${reason}`);
    for (const u of urls.slice(0, 2)) console.log(pc.dim(`         ${u}`));
    if (urls.length > 2) console.log(pc.dim(`         … ${urls.length - 2} more`));
  }

  if (spec.terminal?.commands.length) {
    console.log(`\n ${pc.bold("Terminal commands")} ${pc.dim(`(binaries: ${spec.terminal.binaries.join(", ")}${spec.terminal.cliSignals.length ? `; CLI: ${spec.terminal.cliSignals.join("; ")}` : ""})`)}`);
    for (const c of spec.terminal.commands) console.log(`   ${pc.dim(c.kind.padEnd(8))} $ ${c.cmd}${c.output.length ? pc.dim(`  (+${c.output.length} output lines)`) : ""}`);
  }

  console.log(`\n ${pc.bold("README scene")} ${pc.dim(`${spec.readme.blocks.length} blocks`)}`);
  console.log(`   intro: ${spec.readme.intro ?? pc.dim("none")}`);
  console.log(`   zoom highlights: ${spec.readme.highlights.length ? spec.readme.highlights.join(" · ") : pc.dim("none")}`);

  console.log(`\n ${pc.bold("Builder")} ${owner.name ?? owner.login} (@${owner.login}, ${owner.type})${owner.twitter ? ` · X: @${owner.twitter}` : pc.dim(" · no X/Twitter handle")} ${owner.avatarFile ? pc.dim(`· ${owner.avatarFile}`) : ""}`);

  if (warnings.length) {
    console.log(`\n ${pc.bold(pc.yellow(`Warnings (${warnings.length})`))}`);
    for (const w of warnings) console.log(`   ${pc.yellow("!")} ${w}`);
  }

  if (!written) {
    console.log(`\n ${pc.red(pc.bold("✗ Not suitable for a solo reel (tier E)."))} Nothing was written.`);
    return;
  }
  console.log(`\n ${pc.green("✔")} Spec: ${pc.bold(`reels/${slug}/spec.json`)}`);
  if (preservedHandFields) console.log(pc.dim("   (kept your existing hook/captionBeats/voiceoverScript; use --force to reset them)"));
  console.log(`   Next: fill in ${pc.bold("hook")}, ${pc.bold("captionBeats")} (2-3) and ${pc.bold("voiceoverScript")} (60-85 words), then run ${pc.bold(`pnpm reel render ${slug}`)}`);
}
