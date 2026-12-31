import pc from "picocolors";
import { log, UserError } from "../../lib/log.js";
import { readSpec, writeSpec } from "../../spec/io.js";
import { wordCount } from "../../spec/schema.js";
import { pronunciationVetter, reelListener } from "../../script/listen.js";
import { getScriptWriters } from "../../script/registry.js";
import { joinScript, mergedPronunciations, PART_IDS } from "../../script/validate.js";
import { writeScript } from "../../script/write.js";
import { writePostCopy } from "../../script/postCopy.js";
import { postText } from "../../publish/text.js";
import { gagMenu, resolveGags } from "../../humor/gags.js";
import { humorMaterial } from "../../humor/sources.js";
import { nextVoice, recentReels, recentStyles, STYLE_IDS, voiceIsMale, type StyleId } from "../../humor/styles.js";
import { voiceDefaults } from "../../config/brand.js";
import { isSupertonicVoice } from "../../tts/supertonic.js";
import { getProvider } from "../../tts/registry.js";
import type { Gag } from "../../spec/schema.js";

function gagSummary(g: Gag): string {
  switch (g.type) {
    case "emoji":
      return `${g.emoji} ${g.motion}`;
    case "meme":
      return `${g.template}: ${g.caption ?? (g.labels ?? []).join(" / ")}`;
    case "photo":
      return `${g.query}${g.credit ? ` (${g.credit})` : ""}`;
    case "chart":
      return `${g.ticker} ${g.range}: ${g.label}`;
    case "card":
      return `${g.kind}: ${g.title}${g.body ? ` / ${g.body}` : ""}`;
    case "text":
      return g.lines.join(" / ");
    case "stamp":
      return g.text;
    case "vs":
      return `✗ ${g.nope} / ✓ ${g.yep}`;
    case "loading":
      return `${g.label} ${g.percent}%`;
    case "zoom":
      return g.text ?? "";
  }
}

/** Write hook, caption beats and voice-over script into reels/<slug>/spec.json with an LLM. */
export async function scriptCommand(slug: string, opts: { force?: boolean; provider?: string; model?: string; feedback?: string | undefined; style?: string | undefined }): Promise<void> {
  const read = await readSpec(slug);
  if (read.tier.chosen === "E") throw new UserError("Tier E repos can't be made into a reel, so there's nothing to script.");
  if ((read.voiceoverScript.trim() || read.hook.trim()) && !opts.force) {
    throw new UserError(`reels/${slug}/spec.json already has a script.`, `Re-run with --force to replace it: pnpm reel script ${slug} --force`);
  }
  if (opts.style && !STYLE_IDS.includes(opts.style as StyleId)) throw new UserError(`Unknown style "${opts.style}".`, `Use one of: ${STYLE_IDS.join(", ")}`);

  const writers = getScriptWriters({ only: opts.provider, model: opts.model });

  // Calm explainer ("straight") unless a joke style is asked for with --style.
  const style: StyleId = (opts.style as StyleId | undefined) ?? "straight";
  const material = style === "straight" ? null : await humorMaterial().catch((err: unknown) => (log.warn(`No joke material today (${(err as Error).message}).`), null));
  const recent = await recentReels(12, slug);
  // Reels take turns between the female and the male house voice; a remake keeps its voice.
  const house = getProvider(read.ttsProvider).id === voiceDefaults.provider;
  const keepVoice = opts.feedback && isSupertonicVoice(read.voice);
  const voice = !house || keepVoice ? read.voice : nextVoice(recent[0], { female: voiceDefaults.female, male: voiceDefaults.male });
  const spec = voice ? { ...read, voice } : read;
  const listen = reelListener(spec);
  const vetPronunciations = pronunciationVetter(spec);
  const menu = style === "straight" ? undefined : gagMenu(style, material, recent.map((r) => r.gags));
  log.step(`Style: ${style}${opts.style ? " (chosen)" : " (calm explainer, the default)"}`);
  if (house && voice) log.info(`voice: ${voice} (${voiceIsMale(voice) ? "male" : "female"}${keepVoice ? ", kept for the remake" : ", the other one from the last reel"})`);
  if (menu) log.info(`gag menu: ${menu.types.join(", ")} · templates: ${menu.templates.join(", ") || "(none)"} · emoji motions: ${menu.motions.join(", ")}`);

  log.step(`Writing the script (${writers.map((w) => `${w.provider.id}: ${w.model}`).join(", then ")})`);
  if (!listen) log.info("Paid TTS voice: drafts aren't listened to (length and pronunciation are checked at render).");
  if (opts.feedback) log.info(`Reviewer asked: ${opts.feedback}`);
  const result = await writeScript(spec, {
    writers,
    feedback: opts.feedback,
    humor: { style, material, recent, ...(menu ? { menu } : {}) },
    listen,
    vetPronunciations,
    onPronunciationsDropped: (dropped) => log.info(`dropped pronunciations the voice doesn't need: ${dropped.map(([w, s]) => `${w} → ${s}`).join(", ")}`),
    onAttempt: (n, problems, heard) => {
      const sound = heard ? `, ${heard.durationSec.toFixed(1)}s spoken` : "";
      if (problems.length) {
        log.info(`attempt ${n}: ${problems.length} problem${problems.length > 1 ? "s" : ""}${sound}, revising`);
        for (const p of problems) console.log(pc.dim(`      • ${p}`));
      } else log.ok(`attempt ${n}: passes every check${sound}`);
    },
    onFallback: (failed, error, next) => log.warn(`${failed} failed (${error}); switching to ${next}`),
    onListenError: (error) => log.warn(`Couldn't listen to the draft (${error}); checking the text only.`),
  });
  const { draft, problems } = result;

  const script = joinScript(draft);
  const pronunciations = mergedPronunciations(draft, spec.pronunciations);
  const newPron = Object.fromEntries(Object.entries(pronunciations).filter(([w]) => !(spec.pronunciations ?? {})[w]));
  const gags = style === "straight" ? [] : await resolveGags(slug, draft.gags ?? [], material);

  const { gags: _oldGags, ...rest } = spec;
  await writeSpec({
    ...rest,
    hook: draft.hook,
    captionBeats: draft.captionBeats,
    voiceoverScript: script,
    style,
    ...(gags.length ? { gags } : {}),
    ...(Object.keys(pronunciations).length ? { pronunciations } : {}),
    updatedAt: new Date().toISOString(),
  });

  log.heading(spec.repo.fullName);
  console.log(` ${pc.bold("Style")} ${style}`);
  console.log(` ${pc.bold("Hook")}  ${draft.hook}`);
  console.log(` ${pc.bold("Beats")} ${draft.captionBeats.join(pc.dim(" · "))}`);
  for (const id of PART_IDS) console.log(` ${pc.dim(id.padEnd(9))}${pc.dim(`(${wordCount(draft.script[id])})`.padEnd(6))} ${draft.script[id]}`);
  for (const g of gags) console.log(` ${pc.bold("Gag")}   ${g.type} at "${g.at}"${pc.dim(` ${gagSummary(g)}`)}`);
  const spoken = result.heard ? ` · ${result.heard.durationSec.toFixed(1)}s spoken` : "";
  console.log(pc.dim(` ${wordCount(script)} words${spoken} · written by ${result.writtenBy}`));
  if (Object.keys(newPron).length) console.log(pc.dim(` pronunciations: ${JSON.stringify(newPron)}`));
  if (problems.length) {
    log.warn(`Best draft after ${result.attempts} attempts still has ${problems.length} issue${problems.length > 1 ? "s" : ""} (written anyway; render will flag sync problems):`);
    for (const p of problems) log.info(`  • ${p}`);
  }

  // The post copy follows the script, so a new script always gets new copy.
  try {
    await captionsCommand(slug, { force: true, provider: opts.provider, model: opts.model });
  } catch (err) {
    log.warn(`Couldn't write the post text (${(err as Error).message}); publishing will use the template until: pnpm reel captions ${slug}`);
  }
  console.log(`\n ${pc.green("✔")} Script: ${pc.bold(`reels/${slug}/spec.json`)}\n   Next: ${pc.bold(`pnpm reel render ${slug}`)}`);
}

/** Fetch (or read today's cache of) the joke material and show what each source returned. */
export async function humorCommand(opts: { refresh?: boolean }): Promise<void> {
  log.step("Joke material");
  const m = await humorMaterial({ refresh: opts.refresh });
  const show = (title: string, xs: string[]) => {
    console.log(`\n ${pc.bold(title)} ${pc.dim(`(${xs.length})`)}`);
    for (const x of xs.slice(0, 6)) console.log(pc.dim(`   • ${x}`));
  };
  show("Memes this week", m.memes);
  show("Tech news", m.techNews);
  show("Headlines", m.news);
  show("Trending searches", m.trends);
  show("Stocks", m.stocks.map((s) => `${s.ticker} ${s.price} · ${s.change1wPct}% week · ${s.change1yPct}% year · ${s.maxDrawdown1yPct}% from high, +${s.reboundFromLowPct}% off the low`));
  show("Billionaires", m.billionaires.map((b) => `#${b.rank} ${b.name} ~${b.worthBillions}B (${b.source})`));
  show("Meme templates", m.memeTemplates.map((t) => t.name));
  const recent = await recentStyles();
  console.log(`\n ${pc.bold("Recent styles")} ${recent.join(", ") || "(none yet)"} ${pc.dim(`→ next random pick avoids these`)}`);
}

/** Write the publishing copy (caption pitch, 5 hashtags) into spec.post. */
export async function captionsCommand(slug: string, opts: { force?: boolean; provider?: string; model?: string }): Promise<void> {
  const spec = await readSpec(slug);
  if (!spec.voiceoverScript.trim()) throw new UserError(`reels/${slug} has no script yet.`, `Write it first: pnpm reel script ${slug}`);
  if (spec.post && !opts.force) throw new UserError(`reels/${slug}/spec.json already has post text.`, `Re-run with --force to replace it: pnpm reel captions ${slug} --force`);

  const writers = getScriptWriters({ only: opts.provider, model: opts.model });
  log.step(`Writing the post text (${writers[0]!.provider.id}: ${writers[0]!.model})`);
  const { copy, problems, writtenBy } = await writePostCopy(spec, {
    writers,
    onFallback: (failed, error, next) => log.warn(`${failed} failed (${error}); switching to ${next}`),
  });
  await writeSpec({ ...(await readSpec(slug)), post: copy, updatedAt: new Date().toISOString() });

  const text = postText({ ...spec, post: copy });
  console.log(`\n ${pc.bold("Instagram caption")}\n${pc.dim(text.caption.split("\n").map((l) => `   ${l}`).join("\n"))}`);
  console.log(pc.dim(` written by ${writtenBy}`));
  if (problems.length) {
    log.warn("Best try still has issues (saved anyway; hashtags are topped up or trimmed to 5 when publishing):");
    for (const p of problems) log.info(`  • ${p}`);
  } else log.ok(`post text saved to reels/${slug}/spec.json (edit "post" there to change it)`);
}
