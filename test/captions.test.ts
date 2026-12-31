import { describe, expect, it } from "vitest";
import { alignToScript, mishears } from "../src/captions/align.js";
import { mergeTokens } from "../src/captions/whisper.js";
import { applyPronunciations } from "../src/tts/voiceover.js";
import { splitSentences } from "../src/tts/kokoro.js";

const w = (text: string, startMs: number, endMs: number) => ({ text, startMs, endMs });

describe("mergeTokens", () => {
  it("joins sub-word tokens into words", () => {
    const words = mergeTokens([w(" It", 0, 100), w("'s", 100, 200), w(" called", 200, 500), w(" L", 500, 550), w("azy", 550, 800), w(" Git", 800, 1000), w(".", 1000, 1100)]);
    expect(words.map((x) => x.text)).toEqual(["It's", "called", "Lazy", "Git."]);
    expect(words[2]).toMatchObject({ startMs: 500, endMs: 800 });
  });
});

describe("applyPronunciations", () => {
  it("replaces whole words only, case-insensitively", () => {
    expect(applyPronunciations("lazygit, not Lazygit2 or lazygit.", { lazygit: "lazy git" })).toBe("lazy git, not Lazygit2 or lazy git.");
    expect(applyPronunciations("a UI for Git", { UI: "U I" })).toBe("a U I for Git");
  });
});

describe("splitSentences", () => {
  it("splits on sentence ends only", () => {
    expect(splitSentences("Want one line? Press space. It's 1.5x faster!")).toEqual(["Want one line?", "Press space.", "It's 1.5x faster!"]);
  });
});

describe("alignToScript", () => {
  it("keeps display words and spans pronunciation splits", () => {
    const heard = [w("It's", 0, 200), w("called", 200, 500), w("Lazy", 500, 800), w("Git.", 800, 1100)];
    const words = alignToScript("It's called lazygit.", { lazygit: "lazy git" }, heard, 1200);
    expect(words.map((x) => x.text)).toEqual(["It's", "called", "lazygit."]);
    expect(words[2]).toMatchObject({ startMs: 500, endMs: 1100, measured: true });
  });
  it("splits a merged heard word and interpolates misses", () => {
    const heard = [w("It's", 0, 200), w("called", 200, 500), w("lazygit", 500, 1100), w("today", 1100, 1500)];
    const words = alignToScript("It's called lazy git today", undefined, heard, 1600);
    expect(words.map((x) => x.text)).toEqual(["It's", "called", "lazy", "git", "today"]);
    expect(words[2]!.startMs).toBe(500);
    expect(words[3]!.endMs).toBeLessThanOrEqual(1100);
    expect(words[3]!.startMs).toBeGreaterThan(500);
    for (let i = 1; i < words.length; i++) expect(words[i]!.startMs).toBeGreaterThanOrEqual(words[i - 1]!.startMs);
  });
  it("tolerates whisper spelling variants", () => {
    const heard = [w("cherry-pick", 0, 400), w("commits", 400, 800)];
    expect(alignToScript("cherrypick commits", undefined, heard, 900).every((x) => x.measured)).toBe(true);
  });
});

describe("mishears", () => {
  it("flags mispronounced words", () => {
    const heard = [w("a", 0, 100), w("terminal", 100, 400), w("we", 400, 600), w("for", 600, 700), w("Git", 700, 900)];
    expect(mishears("a terminal UI for Git", undefined, heard)).toEqual([{ word: "UI", heardAs: "we" }]);
  });
});

describe("mishears tolerance", () => {
  it("ignores split/joined words", () => {
    const heard = [w("cherry", 0, 100), w("pick", 100, 200), w("open-source", 200, 600), w("and", 600, 700)];
    expect(mishears("cherry-pick open source and", undefined, heard)).toEqual([]);
  });
  it("ignores a spelled-out pronunciation whisper writes as one word", () => {
    const heard = [w("the", 0, 100), w("JQLang", 100, 700), w("team", 700, 900)];
    expect(mishears("the jqlang team", { jqlang: "J Q lang" }, heard)).toEqual([]);
  });
});

describe("alignToScript merged-next", () => {
  it("splits a heard compound with the following word", () => {
    const heard = [w("It's", 0, 300), w("open-source", 300, 1300), w("and", 1300, 1500)];
    const words = alignToScript("It's open source and", undefined, heard, 1600);
    expect(words[0]).toMatchObject({ startMs: 0, endMs: 300 });
    expect(words[1]!.startMs).toBe(300);
    expect(words[2]!.startMs).toBeGreaterThan(500);
    expect(words[2]!.endMs).toBe(1300);
  });
});
