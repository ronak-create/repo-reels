import pc from "picocolors";
import { log, UserError } from "../../lib/log.js";
import { discover, makeFromStack, queueNeedsReels, readStack, readyToPost, stackConfig, waitingForReview } from "../../source/stack.js";

/** `reel discover`: find repos for the stack. */
export async function discoverCommand(opts: { perTopic?: string | number; topic?: string }): Promise<void> {
  const perTopic = opts.perTopic === undefined ? undefined : Number(opts.perTopic);
  if (perTopic !== undefined && !(perTopic > 0)) throw new UserError("--per-topic must be a positive number.");
  log.step("Searching GitHub for repos to feature");
  const { added, total } = await discover({ ...(perTopic ? { perTopic } : {}), ...(opts.topic ? { topics: opts.topic.split(",").map((t) => t.trim()) } : {}) });
  const by = (v: string) => added.filter((e) => e.visuals === v).length;
  log.ok(`added ${added.length} (${by("video")} with a video/GIF demo, ${by("images")} with screenshots, ${by("none")} README-only); stack has ${total}`);
}

/** `reel batch`: make reels from the stack without posting them; the bot drips them into #review-queue. */
export async function batchCommand(opts: { count?: string | number; whenNeeded?: boolean }): Promise<void> {
  const count = Number(opts.count ?? 10);
  if (!(count > 0)) throw new UserError("--count must be a positive number.");
  if (opts.whenNeeded) {
    const { need, daysLeft } = await queueNeedsReels();
    if (!need) {
      log.skip(`The publishing queue still has ${daysLeft.toFixed(1)} days of reels; new ones are made once it's under ${stackConfig.makeWhenQueueDaysBelow} days.`);
      return;
    }
  }
  log.heading(`Making ${count} reel${count > 1 ? "s" : ""} from the stack`);
  const r = await makeFromStack(count, (m) => console.log(pc.bold(`\n▶ ${m}`)));
  log.heading("Batch done");
  log.ok(`made ${r.made.length}: ${r.made.join(", ") || "none"}`);
  if (r.skipped.length) log.skip(`skipped ${r.skipped.length}: ${r.skipped.join(", ")}`);
  if (r.failed.length) log.warn(`failed ${r.failed.length}: ${r.failed.join(", ")}`);
  if (r.stoppedBy) log.warn(`stopped early (try again later): ${r.stoppedBy}`);
}

/** `reel stack`: where the stack stands. */
export async function stackCommand(): Promise<void> {
  const entries = await readStack();
  const count = (s: string) => entries.filter((e) => e.status === s).length;
  const ready = await readyToPost();
  const waiting = await waitingForReview();
  log.step("Reel stack");
  console.log(`    ${entries.length} found · ${count("new")} not made yet · ${count("made")} made · ${count("skipped")} skipped · ${count("failed")} failed`);
  console.log(`    ${pc.bold(String(ready.length))} ready to post · ${waiting.length} waiting in #review-queue (the bot tops it up to ${stackConfig.reviewTarget} each day after ${stackConfig.dripHour}:00)`);
  const days = ready.length / stackConfig.reviewTarget;
  console.log(`    ${pc.dim(`ready reels last about ${days.toFixed(1)} days at ${stackConfig.reviewTarget}/day; the bot makes up to ${stackConfig.refillPerDay} more a day while fewer than ${stackConfig.readyMin} are ready`)}`);
  const next = entries.filter((e) => e.status === "new").slice(0, 10);
  if (next.length) console.log(`\n    Next to make: ${next.map((e) => `${e.repo} ${pc.dim(`(${e.visuals}, ★${e.stars})`)}`).join(", ")}`);
  const failed = entries.filter((e) => e.status === "failed");
  if (failed.length) console.log(`\n    Failed: ${failed.map((e) => `${e.repo} ${pc.dim(`(${e.note})`)}`).join("; ")}`);
}
