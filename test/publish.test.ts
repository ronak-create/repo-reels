import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { brand } from "../src/config/brand.js";
import { graphError } from "../src/publish/instagram.js";
import { postText } from "../src/publish/text.js";
import { checkPostCopy, cleanHashtag } from "../src/script/postCopy.js";
import { SpecSchema, type Spec } from "../src/spec/schema.js";

const spec = (slug: string): Spec => SpecSchema.parse(JSON.parse(readFileSync(`test/fixtures/specs/${slug}.json`, "utf8")));

const written = {
  pitch: "Send files and messages between your phone and laptop over your own Wi-Fi. No account, no internet, no size limits from a cloud service. It works on Windows, macOS, Linux, Android and iOS. 📲",
  hashtags: ["#opensource", "#flutter", "#filesharing", "#airdrop", "#privacy"],
};

describe("postText", () => {
  it("falls back to a template from the repo's description and topics", () => {
    const s = spec("localsend-localsend");
    const t = postText({ ...s, post: undefined }, "acme.dev");
    expect(t.source).toBe("template");
    expect(t.caption.split("\n")[0]).toBe(s.hook);
    expect(t.caption).toContain("github.com/localsend/localsend");
    expect(t.caption).toContain("Follow @acme.dev for more.");
  });

  it("leaves the follow line off without an Instagram handle", () => {
    expect(postText(spec("localsend-localsend"), "").caption).not.toContain("Follow @");
  });

  it("uses the written copy, with credit and exactly 5 hashtags", () => {
    const t = postText({ ...spec("localsend-localsend"), post: written }, "acme.dev");
    expect(t.source).toBe("written");
    expect(t.caption).toContain(written.pitch);
    expect(t.caption).toContain(`${brand.emoji} Built by the LocalSend team · github.com/localsend/localsend`);
    expect(t.caption.trim().split("\n").at(-1)).toBe("#opensource #flutter #filesharing #airdrop #privacy");
    expect(t.firstComment).toBe(`${brand.emoji} Repo: github.com/localsend/localsend (built by the LocalSend team)`);
  });

  it("trims or tops up hashtags to Instagram's 5", () => {
    const s = spec("localsend-localsend");
    const tags = (h: string[]) => postText({ ...s, post: { ...written, hashtags: h } }).caption.trim().split("\n").at(-1)!.split(" ");
    expect(tags(["#a1", "#b2", "#c3", "#d4", "#e5", "#f6", "#g7"])).toHaveLength(5);
    expect(tags(["#privacy"])).toEqual(["#privacy", "#opensource", "#dart", "#filesharing", "#flutter"]);
  });

  it("drops noise topics and keeps markup out of the hook", () => {
    const t = postText({ ...spec("charmbracelet-glow"), post: undefined, hook: "<b>Read markdown in style</b>" });
    expect(t.caption.split("\n")[0]).not.toMatch(/[<>]/);
    expect(t.caption).not.toContain("#hacktoberfest");
    expect(t.caption).toContain("#markdown");
  });
});

describe("post copy checks", () => {
  it("accepts good copy", () => {
    expect(checkPostCopy(JSON.stringify(written))).toEqual({ copy: written, problems: [] });
  });

  it("names every problem so the model can fix it", () => {
    const { problems } = checkPostCopy(JSON.stringify({ pitch: "Link in bio! Check github.com/x #cool", hashtags: ["#a", "#files", "#files"] }));
    expect(problems.join("\n")).toMatch(/pitch" is \d+ words/);
    expect(problems.join("\n")).toMatch(/links or @mentions/);
    expect(problems.join("\n")).toMatch(/link in bio/);
    expect(problems.join("\n")).toMatch(/exactly 5 different hashtags.*got 1 usable/);
    expect(checkPostCopy("not json").problems).toEqual(["The answer was not valid JSON."]);
  });

  it("cleans hashtags", () => {
    expect(cleanHashtag("Open-Source")).toBe("#OpenSource");
    expect(cleanHashtag("##rust")).toBe("#rust");
    expect(cleanHashtag("#2026")).toBeNull();
    expect(cleanHashtag("#")).toBeNull();
  });
});

describe("Instagram errors", () => {
  it("explains expired tokens, the daily limit and missing permissions", () => {
    expect(graphError(400, { error: { message: "Error validating access token", code: 190 } }, "publish the Reel").hint).toMatch(/INSTAGRAM_ACCESS_TOKEN/);
    expect(graphError(400, { error: { message: "limit", code: 9, error_subcode: 2207042 } }, "publish the Reel").message).toMatch(/publishing limit/);
    expect(graphError(403, { error: { message: "nope", code: 10 } }, "publish the Reel").hint).toMatch(/instagram_business_content_publish/);
    expect(graphError(500, {}, "upload the video").message).toBe("Instagram couldn't upload the video: HTTP 500.");
  });
});
