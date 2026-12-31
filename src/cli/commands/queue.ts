import pc from "picocolors";
import { brand } from "../../config/brand.js";
import { log, UserError } from "../../lib/log.js";
import { addToQueue, pullQueue, QUEUE_REPO, readQueue, runQueue } from "../../queue/index.js";
import { timeLabel, type QueueItem } from "../../queue/schedule.js";
import { readyToPost, waitingForReview } from "../../source/stack.js";

function state(i: QueueItem): string {
  if (i.doneAt) return pc.green("published");
  if (i.gaveUpAt) return pc.red(`gave up: ${i.lastError ?? "?"}`);
  if (i.attempts) return pc.yellow(`failed ${i.attempts}x: ${i.lastError ?? "?"}`);
  return pc.dim("waiting");
}

function printQueue(items: QueueItem[]): void {
  for (const i of items) console.log(`    ${timeLabel(i.at).padEnd(22)} ${i.slug.padEnd(44)} ${state(i)}`);
  const left = items.filter((i) => !i.doneAt && !i.gaveUpAt);
  console.log(pc.dim(`\n    ${items.length} in the queue · ${left.length} still to go${left.length ? ` · last one ${timeLabel(left.at(-1)!.at)}` : ""}`));
}

/** `reel queue [action] [...slugs]`: add | run | pull | (no action) show. */
export async function queueCommand(action: string | undefined, slugs: string[], opts: { by?: string; waiting?: boolean }): Promise<void> {
  if (action === "add") {
    // --waiting: everything made and not published (waiting in #review-queue + ready in the stack).
    const list = opts.waiting ? [...(await waitingForReview()), ...(await readyToPost())] : slugs;
    if (!list.length) throw new UserError("Name the reels to queue.", "pnpm reel queue add <slug> [more slugs]   or   pnpm reel queue add --waiting");
    log.step(`Adding ${list.length} reel${list.length === 1 ? "" : "s"} to ${QUEUE_REPO}`);
    await addToQueue(list, opts.by ?? brand.name);
    printQueue((await readQueue()).items);
    return;
  }
  if (action === "run") {
    await runQueue();
    return;
  }
  if (action === "pull") {
    log.step("Copying what the queue published back into reels/");
    printQueue((await pullQueue()).items);
    return;
  }
  if (action) throw new UserError(`Unknown queue action: ${action}.`, "Use: add, run, pull (or nothing, to show the queue)");
  log.step(`Publishing queue (${QUEUE_REPO || "not set up"}, as of the last add/pull)`);
  printQueue((await readQueue()).items);
}
