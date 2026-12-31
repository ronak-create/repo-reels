import { describe, expect, it } from "vitest";
import { MAX_ATTEMPTS, nextFree, nextSlots, pickNext, pickRetry, timeLabel, type QueueItem, type Schedule } from "../src/queue/schedule.js";

const item = (slug: string, at: string, over: Partial<QueueItem> = {}): QueueItem => ({ slug, at, by: "test", attempts: 0, ...over });

/** A fixed schedule, so the tests don't depend on org.config.json. */
const IST: Schedule = { slots: ["10:00", "15:00", "20:00"], utcOffsetMinutes: 330, timezoneLabel: "IST" };

describe("nextSlots", () => {
  it("uses the local posting times", () => {
    // 2026-10-19 09:00 IST = 03:30 UTC
    expect(nextSlots(new Date("2026-10-19T03:30:00Z"), 4, IST)).toEqual([
      "2026-10-19T04:30:00.000Z",
      "2026-10-19T09:30:00.000Z",
      "2026-10-19T14:30:00.000Z",
      "2026-10-20T04:30:00.000Z",
    ]);
  });

  it("starts after the given time, never at it", () => {
    expect(nextSlots(new Date("2026-10-19T09:30:00Z"), 1, IST)).toEqual(["2026-10-19T14:30:00.000Z"]);
  });

  it("rolls over to the next local day, even before UTC midnight", () => {
    // 2026-10-19 23:00 IST = 17:30 UTC (still the 19th in UTC, the local day is the 19th too)
    expect(nextSlots(new Date("2026-10-19T17:30:00Z"), 1, IST)).toEqual(["2026-10-20T04:30:00.000Z"]);
    // 2026-10-20 02:00 IST = 2026-10-19 20:30 UTC: the local day is already the 20th
    expect(nextSlots(new Date("2026-10-19T20:30:00Z"), 1, IST)).toEqual(["2026-10-20T04:30:00.000Z"]);
  });

  it("works west of UTC, with slots given in any order", () => {
    const newYork: Schedule = { slots: ["18:00", "09:00"], utcOffsetMinutes: -300, timezoneLabel: "EST" };
    expect(nextSlots(new Date("2026-12-01T02:00:00Z"), 3, newYork)).toEqual(["2026-12-01T14:00:00.000Z", "2026-12-01T23:00:00.000Z", "2026-12-02T14:00:00.000Z"]);
  });
});

describe("nextFree", () => {
  it("continues after the last scheduled reel", () => {
    const items = [item("a", "2026-10-25T14:30:00.000Z")];
    expect(nextFree(items, new Date("2026-10-19T00:00:00Z"), 2, IST)).toEqual(["2026-10-26T04:30:00.000Z", "2026-10-26T09:30:00.000Z"]);
  });

  it("never schedules in the past", () => {
    const items = [item("a", "2026-10-01T04:30:00.000Z", { doneAt: "x" })];
    expect(nextFree(items, new Date("2026-10-19T05:00:00Z"), 1, IST)).toEqual(["2026-10-19T09:30:00.000Z"]);
  });
});

describe("pickNext", () => {
  const now = new Date("2026-10-20T05:00:00Z");

  it("picks nothing before it's due", () => {
    expect(pickNext([item("a", "2026-10-20T09:30:00.000Z")], now)).toBeUndefined();
  });

  it("picks the earliest due, untried reel, one at a time", () => {
    const items = [item("b", "2026-10-20T04:30:00.000Z"), item("a", "2026-10-19T14:30:00.000Z"), item("c", "2026-10-20T09:30:00.000Z")];
    expect(pickNext(items, now)?.slug).toBe("a");
  });

  it("skips finished and abandoned reels", () => {
    const items = [item("a", "2026-10-19T04:30:00.000Z", { doneAt: "x" }), item("b", "2026-10-19T09:30:00.000Z", { gaveUpAt: "x", attempts: MAX_ATTEMPTS }), item("c", "2026-10-20T04:30:00.000Z")];
    expect(pickNext(items, now)?.slug).toBe("c");
  });

  it("puts a new reel before a retry, and retries only after a gap", () => {
    const failed = item("a", "2026-10-19T14:30:00.000Z", { attempts: 1, lastTry: "2026-10-20T04:40:00.000Z" });
    expect(pickNext([failed, item("b", "2026-10-20T04:30:00.000Z")], now)?.slug).toBe("b");
    expect(pickNext([failed], now)).toBeUndefined();
    expect(pickNext([failed], new Date("2026-10-20T05:40:00Z"))?.slug).toBe("a");
  });

  it("pickRetry finds the failed reel a fresh run should also retry", () => {
    const later = new Date("2026-10-20T09:40:00Z");
    const failed = item("a", "2026-10-19T14:30:00.000Z", { attempts: 1, lastTry: "2026-10-20T04:40:00.000Z" });
    const fresh = item("b", "2026-10-20T09:30:00.000Z");
    expect(pickRetry([failed, fresh], later, "b")?.slug).toBe("a");
    expect(pickRetry([fresh], later, "b")).toBeUndefined();
    expect(pickRetry([failed, fresh], new Date("2026-10-20T05:00:00Z"), "b")).toBeUndefined();
    expect(pickRetry([item("c", "2026-10-19T14:30:00.000Z", { attempts: MAX_ATTEMPTS, lastTry: "2026-10-19T15:00:00.000Z" })], later)).toBeUndefined();
  });

  it("stops retrying after MAX_ATTEMPTS", () => {
    expect(pickNext([item("a", "2026-10-19T14:30:00.000Z", { attempts: MAX_ATTEMPTS, lastTry: "2026-10-19T15:00:00.000Z" })], now)).toBeUndefined();
  });
});

it("labels times in the schedule's timezone", () => {
  expect(timeLabel("2026-10-21T09:30:00.000Z", IST)).toBe("Wed 21 Oct, 15:00 IST");
});
