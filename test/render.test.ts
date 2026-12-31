import { describe, expect, it } from "vitest";
import { computeTiming, sentenceBoundaries } from "../src/render/timing.js";
import { buildPages } from "../src/render/components/Captions.js";
import { matchBeatsToMedia } from "../src/render/props.js";
import type { SpecMedia } from "../src/spec/schema.js";

const w = (text: string, startMs: number, endMs: number) => ({ text, startMs, endMs });

describe("computeTiming", () => {
  const words = [w("One.", 0, 400), w("Two", 3000, 3300), w("three.", 3300, 3600), w("Four", 9000, 9400), w("five.", 9400, 9800), w("Six", 20000, 20400), w("seven.", 20400, 29000)];
  const t = computeTiming({ voDurationSec: 29, tailSec: 1.5, fps: 30, captions: words });

  it("covers the whole reel contiguously", () => {
    const s = t.scenes;
    expect(s.hook.from).toBe(0);
    expect(s.demo.from).toBe(s.hook.from + s.hook.duration);
    expect(s.what.from).toBe(s.demo.from + s.demo.duration);
    expect(s.builder.from).toBe(s.what.from + s.what.duration);
    expect(s.end.from + s.end.duration).toBe(t.totalFrames);
    expect(t.totalFrames).toBe(29 * 30 + 45);
  });
  it("puts every cut on a sentence end", () => {
    expect(sentenceBoundaries(words)).toEqual([1700, 6300, 14900]);
    // A realistic script: a sentence ends every ~3.5s.
    const ends = [3500, 7000, 10500, 14000, 17500, 21000, 24500, 28000];
    const many = ends.flatMap((e, i) => [w("word", e - 900, e - 500), w(`end${i}.`, e - 500, e - 200)]);
    const tt = computeTiming({ voDurationSec: 29, tailSec: 1.5, fps: 30, captions: many });
    const bounds = sentenceBoundaries(many);
    for (const id of ["demo", "what", "builder", "end"] as const) {
      const ms = (tt.scenes[id].from / 30) * 1000;
      expect(bounds.some((b) => Math.abs(b - ms) <= 34)).toBe(true);
    }
    expect(tt.scenes.end.duration).toBeGreaterThanOrEqual(75);
  });
  it("does not cut between a question and its answer", () => {
    // Demo target is 53% of 29s ≈ 15.4s: the "narrower?" pause (15.5s) is nearest, but the cut
    // should wait for the answer to finish (17.5s).
    const qa = [
      w("Hook.", 0, 3000), w("Feature", 3500, 5000), w("one.", 5000, 9000), w("Feature", 9500, 11000), w("two.", 11000, 12000),
      w("Narrower?", 12400, 15400), w("Wrap", 15600, 16500), w("it.", 16500, 17400),
      w("What", 17600, 20000), w("it", 20000, 22000), w("is.", 22000, 24000), w("Builder.", 24200, 27000), w("Link.", 27200, 29000),
    ];
    const tq = computeTiming({ voDurationSec: 29, tailSec: 1.5, fps: 30, captions: qa });
    expect(tq.scenes.what.from).toBe(Math.round(17.5 * 30));
  });
});

describe("buildPages", () => {
  it("max 3 words, breaks at punctuation and pauses", () => {
    const pages = buildPages([w("a", 0, 100), w("b,", 100, 200), w("c", 200, 300), w("d", 300, 400), w("e", 400, 500), w("f", 500, 600), w("g", 1200, 1300)]);
    expect(pages.map((p) => p.words.map((x) => x.text).join(" "))).toEqual(["a b,", "c d e", "f", "g"]);
    expect(pages[0]!.endMs).toBe(200 + 0); // next page starts right away
  });
});

describe("matchBeatsToMedia", () => {
  const m = (id: string, section: string) => ({ id, section, alt: "", kind: "video" }) as SpecMedia;
  it("pairs beats with the clip from the matching README section", () => {
    const clips = [m("v1", "Bisect"), m("v2", "Stage individual lines"), m("v3", "Interactive Rebase"), m("v4", "Cherry-pick")];
    const out = matchBeatsToMedia(["Stage single lines", "Rebase without the pain", "Cherry-pick in one key"], clips);
    expect(out.map((x) => x?.id)).toEqual(["v2", "v3", "v4"]);
  });
  it("falls back to README order without reusing clips", () => {
    const out = matchBeatsToMedia(["Fast", "Pretty"], [m("v1", "Bisect"), m("v2", "Undo")]);
    expect(out.map((x) => x?.id)).toEqual(["v1", "v2"]);
  });
});

import { matchBeatsToBlocks } from "../src/render/props.js";
import { builderDisplayName } from "../src/lib/text.js";

describe("builderDisplayName", () => {
  it("capitalises an all-lowercase person's name, leaves brands and mixed case alone", () => {
    expect(builderDisplayName("jane doe")).toBe("Jane Doe");
    expect(builderDisplayName("jqlang")).toBe("jqlang");
    expect(builderDisplayName("Jesse Duffield")).toBe("Jesse Duffield");
    expect(builderDisplayName("danielle de la Cruz")).toBe("danielle de la Cruz");
  });
});
import type { SpecReadmeBlock } from "../src/spec/schema.js";

describe("matchBeatsToBlocks", () => {
  const blocks: SpecReadmeBlock[] = [
    { type: "heading", depth: 1, text: "jq" },
    { type: "paragraph", text: "jq is a lightweight command-line JSON processor." },
    { type: "heading", depth: 2, text: "Installation" },
    { type: "paragraph", text: "Download prebuilt binaries from the release page." },
    { type: "heading", depth: 2, text: "Docker Image" },
    { type: "paragraph", text: "Pull the jq image to start quickly with Docker." },
  ];
  it("sends each beat to the section that matches it, never the same block twice", () => {
    expect(matchBeatsToBlocks(["Runs in Docker", "Prebuilt binaries"], blocks, [])).toEqual([4, 2]);
  });
  it("falls back to the intro, then highlighted sections, in README order", () => {
    expect(matchBeatsToBlocks(["Blazing fast", "Tiny"], blocks, ["Docker Image"])).toEqual([1, 4]);
  });
  it("moves off the block the hook already shows", () => {
    expect(matchBeatsToBlocks(["Tiny"], blocks, ["Docker Image"], [1])).toEqual([4]);
    expect(matchBeatsToBlocks(["Runs in Docker"], blocks, [], [1])).toEqual([4]);
  });
  it("goes back to the hook's block when it's the only one that matches", () => {
    // Before: "Lightweight JSON processor" (intro only) scrolled to the unrelated Docker section.
    expect(matchBeatsToBlocks(["Lightweight JSON processor", "Prebuilt binaries"], blocks, ["Docker Image"], [1])).toEqual([1, 2]);
    // Once a beat has gone back to it, the next intro-only beat takes the usual fallback.
    expect(matchBeatsToBlocks(["Lightweight", "JSON processor"], blocks, ["Docker Image"], [1])).toEqual([1, 4]);
  });
});

import { syncWarnings } from "../src/render/sync.js";
import type { ReelProps } from "../src/render/types.js";

describe("syncWarnings", () => {
  const base = (captions: ReelProps["captions"]): ReelProps =>
    ({
      timing: { fps: 10, totalFrames: 100, voEndFrame: 90, scenes: { hook: { from: 0, duration: 10 }, demo: { from: 10, duration: 40 }, what: { from: 50, duration: 20 }, builder: { from: 70, duration: 15 }, end: { from: 85, duration: 15 } } },
      builder: { name: "Jesse Duffield", login: "jesseduffield", twitter: null, avatar: null },
      demo: [{ beat: "Stage single lines", mediaId: null, trimBeforeSec: 0, command: null }, { beat: "Rebase without the pain", mediaId: null, trimBeforeSec: 0, command: null }],
      captions,
    }) as unknown as ReelProps;

  it("is quiet when the script follows the scene order", () => {
    expect(syncWarnings(base([w("stage", 2000, 2300), w("rebase", 4000, 4300), w("Jesse", 7500, 7800)]))).toEqual([]);
  });
  it("matches hyphenated spoken words against split beat keywords", () => {
    const props = base([w("stage", 2000, 2300), w("cherry-pick,", 3000, 3300), w("rebase", 4000, 4300), w("Jesse", 7500, 7800)]);
    props.demo.push({ beat: "Cherry-pick in one key", mediaId: null, trimBeforeSec: 0, command: null, readmeBlock: null });
    expect(syncWarnings(props)).toEqual([]);
  });
  it("warns when the builder or a beat isn't spoken in its scene", () => {
    const out = syncWarnings(base([w("Jesse", 2000, 2300), w("stage", 3000, 3300)]));
    expect(out.some((m) => m.startsWith("Builder scene"))).toBe(true);
    expect(out.some((m) => m.includes('"Rebase without the pain"'))).toBe(true);
    expect(out.some((m) => m.includes('"Stage single lines"'))).toBe(false);
  });
});

import { contentBoxFromFrames } from "../src/media/crop.js";

describe("contentBoxFromFrames", () => {
  // 100x50 frames on a dark-gray background (like a terminal recording).
  const frame = (paint: (x: number, y: number) => boolean) => {
    const f = new Uint8Array(100 * 50).fill(30);
    for (let y = 0; y < 50; y++) for (let x = 0; x < 100; x++) if (paint(x, y)) f[y * 100 + x] = 200;
    return f;
  };
  it("finds text sitting in the left part of a wide frame, across all frames", () => {
    const a = frame((x, y) => x >= 10 && x < 40 && y >= 5 && y < 30);
    const b = frame((x, y) => x >= 10 && x < 45 && y >= 20 && y < 45); // a later frame reaches further
    const box = contentBoxFromFrames([a, b, a, b], 100, 50)!;
    expect(box.x).toBeLessThanOrEqual(10);
    expect(box.x + box.w).toBeGreaterThanOrEqual(45);
    expect(box.w).toBeLessThan(45);
    expect(box.y).toBeLessThanOrEqual(5);
    expect(box.y + box.h).toBeGreaterThanOrEqual(45);
  });
  it("ignores a speck that shows up in only one frame", () => {
    const a = frame((x, y) => x >= 10 && x < 40 && y >= 5 && y < 45);
    const speck = frame((x, y) => (x >= 10 && x < 40 && y >= 5 && y < 45) || (x === 90 && y === 25));
    const box = contentBoxFromFrames([a, a, a, speck], 100, 50)!;
    expect(box.x + box.w).toBeLessThan(50);
  });
  it("returns null when the content already fills the frame", () => {
    const full = frame((x, y) => x >= 3 && x < 97 && y >= 2 && y < 48);
    expect(contentBoxFromFrames([full, full], 100, 50)).toBeNull();
  });
});

import { demoLayout } from "../src/render/layout.js";
import { LAYOUT } from "../src/render/theme.js";

describe("demoLayout", () => {
  const media = (id: string, width: number, height: number) => ({ id, role: "demo", kind: "video", file: "", width, height, duration: 5, section: null, poster: null, crop: null }) as const;
  const seg = (mediaId: string) => ({ beat: "x", mediaId, trimBeforeSec: 0, command: null, readmeBlock: null });
  it("moves a short (landscape) card down to the bottom edge and grows the README strip into the space", () => {
    const l = demoLayout({ tier: "A", media: [media("v", 1600, 900)], demo: [seg("v")] });
    expect(l.mediaTop).toBeGreaterThan(LAYOUT.mediaTop);
    expect(l.stripBottom - LAYOUT.stripBottom).toBe(l.mediaTop - LAYOUT.mediaTop);
    expect(l.captionCenterY).toBeLessThan(l.mediaTop);
  });
  it("keeps the default when a card already fills the zone, and for terminal / README tiers", () => {
    expect(demoLayout({ tier: "B", media: [media("p", 900, 1900)], demo: [seg("p")] }).mediaTop).toBe(LAYOUT.mediaTop);
    expect(demoLayout({ tier: "R", media: [], demo: [] }).stripBottom).toBe(LAYOUT.stripBottom);
  });
});
