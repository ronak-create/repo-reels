import { describe, expect, it } from "vitest";
import { checkGags, findPhrase, gagMenu, parseGags, twemojiName } from "../src/humor/gags.js";
import type { HumorMaterial } from "../src/humor/sources.js";
import { nextVoice, pickStyle, repeatProblems, STYLE_IDS, type RecentReel } from "../src/humor/styles.js";
import { checkDraft, jargonProblems, parseDraft } from "../src/script/validate.js";

const material: HumorMaterial = {
  date: "2026-11-26",
  memes: ["new kerning just dropped"],
  techNews: ["Something happened"],
  news: [],
  trends: [],
  stocks: [],
  billionaires: [],
  memeTemplates: [{ name: "Drake Hotline Bling", url: "https://i.imgflip.com/30b1gx.jpg", width: 1200, height: 1200 }],
};

const ctx = () => ({ style: "absurd", material });
const script = "Install Stretchly and you'll grow two inches taller. Okay, not really. But every hour it takes over your screen and makes you stand up.";

describe("findPhrase", () => {
  it("matches words ignoring case and punctuation", () => {
    expect(findPhrase(script.split(" "), "grow two inches taller")).toBe(4);
    expect(findPhrase(script.split(" "), "Okay, NOT really!")).toBe(8);
    expect(findPhrase(script.split(" "), "grow three inches")).toBe(-1);
  });
});

describe("twemojiName", () => {
  it("drops the variation selector except in ZWJ sequences", () => {
    expect(twemojiName("🚀")).toBe("1f680");
    expect(twemojiName("❤️")).toBe("2764");
    expect(twemojiName("🧑‍💻")).toBe("1f9d1-200d-1f4bb");
  });
});

describe("checkGags", () => {
  const ctx = { style: "absurd", material };
  it("accepts gags whose words are in the script", () => {
    const { gags } = parseGags([
      { type: "emoji", at: "grow two inches taller", emoji: "📏", motion: "bounce" },
      { type: "meme", at: "makes you stand up", template: "drake hotline bling", caption: "Sitting vs standing" },
    ]);
    expect(checkGags(gags, script, ctx)).toEqual([]);
  });
  it("flags missing words, unknown templates, and gags in a straight script", () => {
    const { gags } = parseGags([{ type: "meme", at: "grow ten feet", template: "Not A Meme", caption: "x" }]);
    const p = checkGags(gags, script, ctx).join("\n");
    expect(p).toMatch(/not in the voice-over/);
    expect(p).toMatch(/not one of this reel's templates; pick one of: Drake Hotline Bling/);
    expect(checkGags(gags, script, { style: "straight", material })).toHaveLength(1);
    expect(checkGags([], script, ctx).join("\n")).toMatch(/Add 1 to 3/);
  });
  it("never takes fetched fields from the model", () => {
    const { gags } = parseGags([{ type: "emoji", at: "a b", emoji: "🚀", motion: "pop", file: "../../etc/passwd" }]);
    expect(gags[0]).not.toHaveProperty("file");
  });
  it("reports gags in the wrong shape", () => {
    expect(parseGags([{ type: "laser" }]).problems).toHaveLength(1);
  });
});

describe("gagMenu", () => {
  const many: HumorMaterial = {
    ...material,
    memeTemplates: ["Drake Hotline Bling", "Disaster Girl", "This Is Fine", "Evil Kermit", "Monkey Puppet", "Success Kid", "Bad Luck Brian"].map((name) => ({ name, url: "https://x/y.jpg", width: 500, height: 500 })),
  };
  it("leaves out templates recent reels used, and forces a chart for stocks", () => {
    const recent = [[{ type: "meme" as const, at: "a b", template: "Drake Hotline Bling", caption: "x" }]];
    for (let i = 0; i < 30; i++) {
      const m = gagMenu("absurd", many, recent, () => (i * 0.137) % 1);
      expect(m.templates).not.toContain("Drake Hotline Bling");
      expect(m.types).toHaveLength(4);
      expect(m.types).not.toContain("chart");
    }
    expect(gagMenu("stocks", many, []).types).toContain("chart");
  });
  it("only allows the menu's types, and each type once", () => {
    const menu = { types: ["stamp", "zoom"] as Array<"stamp" | "zoom">, templates: [], motions: ["pop" as const] };
    const { gags } = parseGags([
      { type: "stamp", at: "grow two inches taller", text: "LIES" },
      { type: "emoji", at: "makes you stand up", emoji: "🧍", motion: "pop" },
    ]);
    expect(checkGags(gags, script, { ...ctx(), menu }).join("\n")).toMatch(/"emoji" gag, which this reel can't use/);
    const twice = parseGags([
      { type: "stamp", at: "grow two inches taller", text: "LIES" },
      { type: "stamp", at: "makes you stand up", text: "TRUE" },
    ]).gags;
    expect(checkGags(twice, script, { ...ctx(), menu }).join("\n")).toMatch(/once at most/);
  });
});

describe("repeatProblems", () => {
  const recent: RecentReel[] = [{ slug: "infiniflow-ragflow", style: "stocks", opener: "Nvidia lost five hundred ninety billion dollars in a day, you still pay twenty.", gags: [{ type: "emoji", at: "a b", emoji: "🧥", motion: "rain" }], at: "" }];
  it("flags a reused joke or emoji, not shared filler", () => {
    expect(repeatProblems("Nvidia lost five hundred ninety billion dollars once. Link's in the comments.", [], recent).join("\n")).toMatch(/repeats a recent reel/);
    expect(repeatProblems("Your cat has a better sleep schedule than you. Link's in the comments.", [{ type: "emoji", at: "a b", emoji: "🧥", motion: "pop" }], recent).join("\n")).toMatch(/emoji 🧥/);
    expect(repeatProblems("Your cat has a better sleep schedule than you. It's called x. Link's in the comments.", [], recent)).toEqual([]);
  });
});

describe("pickStyle", () => {
  it("never repeats a recent style while others are left", () => {
    const recent = ["absurd", "pun", "meme"] as const;
    for (let i = 0; i < 50; i++) expect(recent).not.toContain(pickStyle([...recent], material, () => i / 50));
  });
  it("skips styles whose material didn't load", () => {
    const empty = { ...material, memes: [], memeTemplates: [], news: [], techNews: [], trends: [] };
    for (let i = 0; i < 50; i++) expect(["news", "meme"]).not.toContain(pickStyle([], empty, () => i / 50));
    expect(STYLE_IDS).toContain(pickStyle([], material));
  });
});

describe("styled drafts", () => {
  it("parses gags and uses the styled word ranges", () => {
    const d = parseDraft(
      JSON.stringify({
        hook: "Break reminder for Windows, Mac, Linux",
        captionBeats: ["Mini breaks", "Long breaks"],
        script: {
          hook: "Install Stretchly and you'll grow two inches taller. Okay, not really.",
          features: "But every hour it takes over your screen and makes you stand up. Mini breaks, long breaks, stretch ideas. You can snooze it, but it knows.",
          what: "It's called stretchly, a free break reminder for Windows, Mac and Linux.",
          builder: "It was built by Jan Hovancik, and it's open source.",
          cta: "Your spine says thanks. Link's in the comments.",
        },
        pronunciations: {},
        gags: [{ type: "emoji", at: "grow two inches taller", emoji: "📏", motion: "bounce" }],
      }),
    );
    if (typeof d === "string") throw new Error(d);
    expect(d.gags).toHaveLength(1);
    expect(checkDraft(d, { builderNames: ["Jan Hovancik"], style: { style: "absurd", material } })).toEqual([]);
  });
});

describe("jargonProblems", () => {
  it("flags buzzwords and acronyms with a plain swap, but not the project's own name", () => {
    const p = jargonProblems("It's a cross-platform, self-hosted tool with a CLI.");
    expect(p).toHaveLength(3);
    expect(p.join(" | ")).toMatch(/"cross-platform".*Windows, Mac and Linux/);
    expect(jargonProblems("It's called Gemini CLI, and it runs on macOS.", "gemini-cli")).toEqual([]);
    expect(jargonProblems("It's called RagFlow, a free app for Windows, Mac and Linux.")).toEqual([]);
  });
});

describe("nextVoice", () => {
  const voices = { female: "af_heart", male: "am_michael" };
  const reel = (voice?: string): RecentReel => ({ slug: "x", style: "pun", gags: [], opener: "", at: "", ...(voice ? { voice } : {}) });
  it("takes turns with the last reel, starting female", () => {
    expect(nextVoice(undefined, voices)).toBe("af_heart");
    expect(nextVoice(reel(), voices)).toBe("am_michael");
    expect(nextVoice(reel("af_bella"), voices)).toBe("am_michael");
    expect(nextVoice(reel("am_michael"), voices)).toBe("af_heart");
    expect(nextVoice(reel("bm_george"), voices)).toBe("af_heart");
  });
});
