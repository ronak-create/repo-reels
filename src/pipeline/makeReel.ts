import { renderCommand } from "../cli/commands/render.js";
import { captionsCommand, scriptCommand } from "../cli/commands/script.js";
import { parseRepoRef, slugFor } from "../github/client.js";
import { log, UserError } from "../lib/log.js";
import { PUBLISHERS, readPublished } from "../publish/index.js";
import type { Tier } from "../extract/tier.js";
import { assertFfmpeg } from "../media/ffmpeg.js";
import type { RenderResult } from "../render/render.js";
import { readSpec } from "../spec/io.js";
import type { Spec } from "../spec/schema.js";
import { initReel } from "./initReel.js";

export type MakeStage = "init" | "script" | "render" | "post";
export const MAKE_STAGES: MakeStage[] = ["init", "script", "render", "post"];

export interface MakeResult {
  slug: string;
  spec: Spec;
  /** Tier E: the README is too thin for a reel; nothing after init ran. */
  skipped: boolean;
  /** True when the spec already had a script (hand-written or from an earlier run) and it was kept. */
  keptScript: boolean;
  render?: RenderResult;
  /** Link to the #review-queue post, when posted. */
  reviewUrl?: string;
  /** Seconds per stage that ran. */
  timings: Partial<Record<MakeStage, number>>;
}

export interface MakeOptions {
  tier?: Tier | undefined;
  /** Start over: reset hand-written fields (init) and rewrite the script. */
  force?: boolean | undefined;
  /** Rewrite the script but keep everything else init has (Discord's Remake button). */
  newScript?: boolean | undefined;
  /** With newScript: what the reviewer wants changed (the Remake form). */
  feedback?: string | undefined;
  /** Posts the rendered reel for review; omit to stop after render. Returns the post's URL. */
  postForReview?: ((slug: string) => Promise<string | undefined>) | undefined;
  onStage?: (stage: MakeStage, state: "start" | "done" | "skipped", detail?: string) => void;
}

/**
 * GitHub URL in, reel posted for review out: init → script → render → post. Every step is the same
 * code as its own command, so a re-run reuses all caches. An existing script is kept (it may be hand
 * edited) unless `force`. Throws on the first failing step.
 */
export async function makeReel(repoUrl: string, opts: MakeOptions = {}): Promise<MakeResult> {
  const timings: MakeResult["timings"] = {};
  const stage = async <T>(name: MakeStage, fn: () => Promise<T>, done?: (r: T) => string | undefined): Promise<T> => {
    opts.onStage?.(name, "start");
    const t = Date.now();
    const r = await fn();
    timings[name] = (Date.now() - t) / 1000;
    opts.onStage?.(name, "done", done?.(r));
    return r;
  };

  await assertFfmpeg();
  // One reel per repo: one that's already out on a platform needs an explicit redo.
  if (!opts.force && !opts.newScript) {
    const ref = parseRepoRef(repoUrl);
    const published = await readPublished(slugFor(ref));
    const done = PUBLISHERS.filter((p) => published[p.id]);
    if (done.length) {
      const when = published[done[0]!.id]!.at.slice(0, 10);
      throw new UserError(
        `${ref.owner}/${ref.repo} is already featured (${done.map((p) => p.label).join(" + ")}, ${when}). Each repo gets one reel.`,
        "To make it again anyway: /reel with redo:true, or pnpm reel make <url> --force.",
      );
    }
  }
  const init = await stage("init", () => initReel(repoUrl, { tier: opts.tier, force: opts.force }), (r) => `Tier ${r.spec.tier.chosen}`);
  const { slug } = init;
  if (!init.written) {
    for (const s of ["script", "render", "post"] as const) opts.onStage?.(s, "skipped", init.spec.tier.reason);
    return { slug, spec: init.spec, skipped: true, keptScript: false, timings };
  }

  const keptScript = Boolean(init.spec.voiceoverScript.trim()) && !opts.force && !opts.newScript;
  if (!keptScript) await stage("script", () => scriptCommand(slug, { force: true, feedback: opts.feedback }));
  else if (init.spec.post) opts.onStage?.("script", "skipped", "kept the existing script");
  else {
    // An older reel: keep its script, add the post text it's missing (the template stands in on failure).
    await stage(
      "script",
      () => captionsCommand(slug, { force: true }).then(() => true, (err: unknown) => (log.warn(`post text: ${(err as Error).message}`), false)),
      (ok) => (ok ? "kept the script, wrote the post text" : "kept the script"),
    );
  }

  const render = await stage("render", () => renderCommand(slug, {}), (r) => `${r.durationSec.toFixed(1)}s`);

  let reviewUrl: string | undefined;
  if (opts.postForReview) reviewUrl = await stage("post", () => opts.postForReview!(slug));
  else opts.onStage?.("post", "skipped", "not posting");

  return { slug, spec: await readSpec(slug), skipped: false, keptScript, render, ...(reviewUrl ? { reviewUrl } : {}), timings };
}
