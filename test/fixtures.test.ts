import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseReadme } from "../src/extract/readme.js";
import { preFilterReason } from "../src/extract/media.js";
import { extractTerminal } from "../src/extract/terminal.js";
import { usableHomepage } from "../src/extract/tier.js";
import { normalizeHomepage } from "../src/extract/urls.js";

/**
 * Regression tests on the real READMEs of the 7 v0 test repos (saved in test/fixtures).
 * They cover everything decided before downloading; size/animation checks need the network.
 */
function load(slug: string) {
  const meta = JSON.parse(readFileSync(`test/fixtures/${slug}.json`, "utf8")) as { owner: string; repo: string; branch: string; readmePath: string; topics: string[]; homepage: string | null };
  const parsed = parseReadme(readFileSync(`test/fixtures/${slug}.md`, "utf8"), meta);
  const candidates = parsed.media.filter((m) => !preFilterReason(m));
  const terminal = extractTerminal(parsed.codeBlocks, meta.repo, meta.topics);
  return { meta, parsed, candidates, terminal };
}
const urls = (xs: Array<{ url: string }>) => xs.map((x) => x.url);

describe("README fixtures", () => {
  it("lazygit (A): demo GIFs from the assets branch survive, sponsors/badges/avatars don't", () => {
    const { candidates, terminal } = load("jesseduffield-lazygit");
    expect(urls(candidates).filter((u) => u.endsWith(".gif")).length).toBe(15);
    expect(urls(candidates).some((u) => /shields|goreportcard|github\.com\/\w+\.png|warp|tuple|subble|discord/.test(u))).toBe(false);
    expect(terminal.cliSignals.length).toBeGreaterThan(0);
  });
  it("glow (A): the user-attachments demo video is found; the badge JPG is filtered", () => {
    const { candidates, terminal } = load("charmbracelet-glow");
    expect(urls(candidates).some((u) => u.includes("user-attachments/assets/"))).toBe(true);
    expect(urls(candidates).some((u) => u.includes("charm-badge"))).toBe(false);
    expect(terminal.binaries).toEqual(["glow"]);
  });
  it("localsend (B): screenshots kept, real intro (not the nav row)", () => {
    const { candidates, parsed } = load("localsend-localsend");
    expect(urls(candidates).filter((u) => /screenshot/.test(u)).length).toBe(2);
    expect(parsed.intro).toMatch(/^LocalSend is a free/);
  });
  it("localsend: the table of contents (and its nested sub-lists) is dropped", () => {
    const { parsed } = load("localsend-localsend");
    const listText = parsed.blocks.flatMap((b) => (b.type === "list" ? b.items : []));
    expect(listText).not.toContain("About");
    expect(listText).not.toContain("Translation");
    expect(listText).not.toContain("Android");
  });
  it("excalidraw (B): one banner per <picture> (dark), product screenshot kept", () => {
    const { candidates } = load("excalidraw-excalidraw");
    expect(urls(candidates).filter((u) => /cover/.test(u))).toEqual([expect.stringContaining("_dark")]);
    expect(urls(candidates).some((u) => /product_showcase/.test(u))).toBe(true);
  });
  it("jq (C): no media and no direct `jq` usage in the README, so the homepage decides", () => {
    const { candidates, terminal, meta } = load("jqlang-jq");
    expect(candidates).toEqual([]);
    expect(terminal.commands.filter((c) => c.kind === "usage")).toEqual([]);
    expect(usableHomepage(normalizeHomepage(meta.homepage))).toBe("https://jqlang.org/");
  });
  it("homebrew-aict (E): no media, install command only, no homepage", () => {
    const { candidates, terminal, meta } = load("synseqack-homebrew-aict");
    expect(candidates).toEqual([]);
    expect(terminal.commands.map((c) => c.kind)).toEqual(["install"]);
    expect(usableHomepage(normalizeHomepage(meta.homepage))).toBeNull();
  });
  it("FableCut (A): demo video, banner and screenshot; sponsor banner filtered", () => {
    const { candidates } = load("ronak-create-fablecut");
    expect(urls(candidates).some((u) => u.includes("user-attachments/assets/"))).toBe(true);
    expect(urls(candidates).some((u) => /screenshot\.png$/.test(u))).toBe(true);
    expect(urls(candidates).some((u) => /sponsors/.test(u))).toBe(false);
  });
});
