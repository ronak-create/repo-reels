/**
 * The publishing queue's schedule (schedule.json in the private queue repo): which approved reel
 * goes out when, and how each attempt went. Pure functions, shared by the laptop
 * (`reel queue add`) and the cloud runner (`reel queue run`).
 */
import org from "../../org.config.json";

export interface QueueItem {
  slug: string;
  /** When it's due (ISO, UTC). */
  at: string;
  /** Who scheduled it (shown on the review post as "Scheduled by ..."). */
  by: string;
  attempts: number;
  lastTry?: string;
  lastError?: string;
  /** Published everywhere, the #featured post included. */
  doneAt?: string;
  /** Still failing after MAX_ATTEMPTS: left for a human (reported in #mod-log). */
  gaveUpAt?: string;
}

export interface QueueFile {
  items: QueueItem[];
}

export interface Schedule {
  /** Posting times "HH:MM" in local time. */
  slots: readonly string[];
  /** Local time minus UTC, in minutes (India: 330). No daylight saving. */
  utcOffsetMinutes: number;
  timezoneLabel: string;
}

export const SCHEDULE: Schedule = {
  slots: org.queue.slots,
  utcOffsetMinutes: org.queue.utcOffsetMinutes,
  timezoneLabel: org.queue.timezoneLabel,
};

/** Tries per reel before the queue moves on without it. */
export const MAX_ATTEMPTS = 3;
/** A failed reel is tried again on a later run, not straight away. */
export const RETRY_AFTER_MS = 50 * 60_000;

/** The next `count` posting slots strictly after `after`, as ISO (UTC) times. */
export function nextSlots(after: Date, count: number, schedule: Schedule = SCHEDULE): string[] {
  const slots = [...schedule.slots].sort();
  if (!slots.length) throw new Error("org.config.json: queue.slots is empty.");
  const offset = schedule.utcOffsetMinutes * 60_000;
  const out: string[] = [];
  // Midnight of `after`'s local date, as a UTC timestamp.
  const local = new Date(after.getTime() + offset);
  let day = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - offset;
  while (out.length < count) {
    for (const slot of slots) {
      const [h, m] = slot.split(":").map(Number) as [number, number];
      const t = day + (h * 60 + m) * 60_000;
      if (t > after.getTime() && out.length < count) out.push(new Date(t).toISOString());
    }
    day += 24 * 3600_000;
  }
  return out;
}

/** When the next reel added to the queue can go out: after the last scheduled one, never in the past. */
export function nextFree(items: QueueItem[], now: Date, count: number, schedule: Schedule = SCHEDULE): string[] {
  const last = Math.max(now.getTime(), ...items.map((i) => Date.parse(i.at)));
  return nextSlots(new Date(last), count, schedule);
}

/** Due and not finished: what a run may work on. */
export const isOpen = (i: QueueItem, now: Date) => !i.doneAt && !i.gaveUpAt && Date.parse(i.at) <= now.getTime();

/**
 * The one reel this run publishes: the earliest due reel not tried yet, else the earliest failed one
 * whose last try is old enough. One per run, so a backlog (missed runs) drains one at a time
 * instead of posting in a burst.
 */
export function pickNext(items: QueueItem[], now: Date): QueueItem | undefined {
  const open = items.filter((i) => isOpen(i, now)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return open.find((i) => i.attempts === 0) ?? pickRetry(items, now);
}

/**
 * The earliest failed reel whose last try is old enough. A run that publishes a fresh reel also
 * retries one of these, so a failed one isn't starved while fresh reels keep coming due. A retry
 * only posts to the platforms that failed.
 */
export function pickRetry(items: QueueItem[], now: Date, except?: string): QueueItem | undefined {
  return items
    .filter((i) => isOpen(i, now) && i.slug !== except && i.attempts > 0 && i.attempts < MAX_ATTEMPTS)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .find((i) => !i.lastTry || now.getTime() - Date.parse(i.lastTry) >= RETRY_AFTER_MS);
}

/** "Tue 21 Oct, 15:00 IST" */
export function timeLabel(iso: string, schedule: Schedule = SCHEDULE): string {
  const d = new Date(Date.parse(iso) + schedule.utcOffsetMinutes * 60_000);
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()];
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  return `${wd} ${d.getUTCDate()} ${mon}, ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} ${schedule.timezoneLabel}`;
}
