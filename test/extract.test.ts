import { describe, expect, it } from "vitest";
import { resolveMediaUrl } from "../src/extract/urls.js";
import { urlFilterReason } from "../src/extract/badges.js";
import { extractTerminal } from "../src/extract/terminal.js";
import { decideTier } from "../src/extract/tier.js";
import { parseReadme } from "../src/extract/readme.js";
import type { PreparedMedia } from "../src/extract/media.js";

const ctx = { owner: "o", repo: "r", branch: "main", readmePath: "README.md" };

describe("resolveMediaUrl", () => {
  it("resolves repo-relative paths to raw URLs", () => {
    expect(resolveMediaUrl("docs/demo.gif", ctx)).toBe("https://raw.githubusercontent.com/o/r/main/docs/demo.gif");
    expect(resolveMediaUrl("./img/a.png", ctx)).toBe("https://raw.githubusercontent.com/o/r/main/img/a.png");
    expect(resolveMediaUrl("/img/a.png", ctx)).toBe("https://raw.githubusercontent.com/o/r/main/img/a.png");
  });
  it("resolves like github.com: ../ from a root README points into another branch (lazygit trick)", () => {
    expect(resolveMediaUrl("../assets/demo/x.gif", ctx)).toBe("https://raw.githubusercontent.com/o/r/assets/demo/x.gif");
  });
  it("resolves relative to a nested README", () => {
    expect(resolveMediaUrl("shot.png", { ...ctx, readmePath: ".github/README.md" })).toBe("https://raw.githubusercontent.com/o/r/main/.github/shot.png");
  });
  it("maps blob/raw github.com URLs and decodes entities", () => {
    expect(resolveMediaUrl("https://github.com/a/b/blob/main/x.png?raw=true", ctx)).toBe("https://raw.githubusercontent.com/a/b/main/x.png");
    expect(resolveMediaUrl("https:&#x2F;&#x2F;example.com&#x2F;a.png", ctx)).toBe("https://example.com/a.png");
  });
  it("ignores anchors and data URIs", () => {
    expect(resolveMediaUrl("#features", ctx)).toBeNull();
    expect(resolveMediaUrl("data:image/png;base64,AAA", ctx)).toBeNull();
  });
});

describe("urlFilterReason", () => {
  it("flags badges and SVGs", () => {
    expect(urlFilterReason("https://img.shields.io/github/stars/o/r")).toMatch(/badge/);
    expect(urlFilterReason("https://github.com/o/r/actions/workflows/ci.yml/badge.svg")).toBeTruthy();
    expect(urlFilterReason("https://raw.githubusercontent.com/o/r/main/logo.svg")).toMatch(/SVG/);
    expect(urlFilterReason("https://github.com/someone.png")).toMatch(/avatar/);
  });
  it("keeps real media", () => {
    expect(urlFilterReason("https://raw.githubusercontent.com/o/r/main/demo.gif")).toBeNull();
    expect(urlFilterReason("https://github.com/user-attachments/assets/0b7c1a54-1f5e-4a3e-9c1e-1234567890ab")).toBeNull();
  });
});

describe("parseReadme", () => {
  it("marks badge rows, sponsor sections and bare user-attachment videos", () => {
    const md = [
      "[![a](https://img.shields.io/a)](https://x) [![b](https://img.shields.io/b)](https://y)",
      "",
      "Intro paragraph that is long enough to count as the intro.",
      "",
      "https://github.com/user-attachments/assets/0b7c1a54-1f5e-4a3e-9c1e-1234567890ab",
      "",
      "## Sponsors",
      "",
      "![s](sponsor.png)",
    ].join("\n");
    const p = parseReadme(md, ctx);
    expect(p.media[0]!.inImageRow).toBe(true);
    expect(p.media.find((m) => m.via === "link")?.url).toContain("user-attachments");
    expect(p.media.find((m) => m.rawSrc === "sponsor.png")?.sponsorContext).toBe(true);
    expect(p.intro).toMatch(/^Intro paragraph/);
  });
});

describe("extractTerminal", () => {
  it("picks install + usage with output, and ignores shell-function noise", () => {
    const t = extractTerminal(
      [
        { lang: "sh", text: "brew install jq\nconda install -c conda-forge jq\nscoop bucket add extras", section: "Install" },
        { lang: "console", text: "$ echo '{\"a\":1}' | jq .a\n1\n$ jq --version\njq-1.7", section: "Usage" },
        { lang: "sh", text: 'jq "$@"', section: "Tips" },
      ],
      "jq",
      [],
    );
    expect(t.binaries).toEqual(["jq"]);
    expect(t.commands[0]).toMatchObject({ kind: "install", cmd: "brew install jq" });
    expect(t.commands.filter((c) => c.kind === "usage").map((c) => c.cmd)).toEqual(["jq --version", `echo '{"a":1}' | jq .a`]);
    expect(t.cliSignals.length).toBeGreaterThan(0);
  });
});

describe("decideTier", () => {
  const vid = { kind: "video", role: "hook" } as PreparedMedia;
  const shot = { kind: "image", role: "screenshot" } as PreparedMedia;
  const cli = { commands: [{ cmd: "x --help", output: [], kind: "usage" as const }], binaries: ["x"], cliSignals: ["topics: cli"], usageCount: 3, installCount: 1 };
  const noTerm = { commands: [], binaries: [], cliSignals: [], usageCount: 0, installCount: 0 };

  it("prefers A > B", () => {
    expect(decideTier({ media: [shot, vid], homepage: null, terminal: noTerm }).chosen).toBe("A");
    expect(decideTier({ media: [shot], homepage: "https://x.dev", terminal: cli }).chosen).toBe("B");
  });
  it("prefers D over C for CLI tools", () => {
    const d = decideTier({ media: [], homepage: "https://jqlang.org", terminal: cli });
    expect(d.chosen).toBe("D");
    expect(d.candidates).toEqual(["C", "D"]);
  });
  it("keeps C for non-CLI repos with a site", () => {
    expect(decideTier({ media: [], homepage: "https://app.example.com", terminal: { ...cli, cliSignals: [] } }).chosen).toBe("C");
  });
  it("ignores registry homepages and falls back to the README tour", () => {
    expect(decideTier({ media: [], homepage: "https://www.npmjs.com/package/x", terminal: noTerm, readmeTextBlocks: 6 }).chosen).toBe("R");
  });
  it("skips (E) only when the README is too thin too", () => {
    expect(decideTier({ media: [], homepage: null, terminal: noTerm, readmeTextBlocks: 1 }).chosen).toBe("E");
  });
  it("tours the README instead of recording a CLI's docs site (jq)", () => {
    // jq: no `cli` topic and no runnable examples, but the description says it's a command-line tool.
    const d = decideTier({ media: [], homepage: "https://jqlang.org", terminal: noTerm, description: "Command-line JSON processor", readmeTextBlocks: 9 });
    expect(d.chosen).toBe("R");
    expect(d.candidates).toEqual(["C", "R"]);
  });
  it("needs usage examples for D: install lines alone are too thin", () => {
    const installOnly = { ...noTerm, commands: [{ cmd: "brew install x", output: [], kind: "install" as const }], cliSignals: ["topics: cli"], installCount: 1 };
    expect(decideTier({ media: [], homepage: null, terminal: installOnly, readmeTextBlocks: 5 }).chosen).toBe("R");
  });
  it("honours --tier override", () => {
    expect(decideTier({ media: [vid], homepage: null, terminal: cli, override: "D" })).toMatchObject({ chosen: "D", overridden: true });
  });
});

import { isNavLine } from "../src/extract/readme.js";

describe("M4 extraction fixes", () => {
  it("detects nav-link rows", () => {
    expect(isNavLine("Homepage • Discord • GitHub • Codeberg")).toBe(true);
    expect(isNavLine("Excalidraw Editor | Blog | Documentation | Excalidraw+")).toBe(true);
    expect(isNavLine("A simple terminal UI for git commands")).toBe(false);
    expect(isNavLine("English (Default) • 中文")).toBe(true);
    expect(isNavLine("Fast and simple. • Works offline, on every device you own.")).toBe(false);
  });
  it("collapses <picture> to the dark variant", () => {
    const html = '<picture><source media="(prefers-color-scheme: dark)" srcset="dark.png"><img src="light.png" alt="x"></picture>';
    const p = parseReadme(html, ctx);
    expect(p.media.map((m) => m.url)).toEqual(["https://raw.githubusercontent.com/o/r/main/dark.png"]);
  });
  it("flags badge file names and resolves Go module install names", () => {
    expect(urlFilterReason("https://stuff.charm.sh/charm-badge.jpg")).toMatch(/badge/);
    const t = extractTerminal([{ lang: "sh", text: "go install github.com/charmbracelet/glow/v3@latest\nglow README.md\nglow -p", section: null }], "glow", []);
    expect(t.binaries).toEqual(["glow"]);
  });
});
