import { describe, expect, it } from "vitest";
import type { GhRepo } from "../src/github/types.js";
import { audienceFit, dripCount, feedOrder, isTemporary, readmeVisuals, rejectReason, scoreCandidate, type StackEntry } from "../src/source/stack.js";

const repo = (over: Partial<GhRepo> = {}): GhRepo => ({
  name: "tool",
  full_name: "someone/tool",
  html_url: "https://github.com/someone/tool",
  description: "A fast terminal tool for browsing logs",
  stargazers_count: 4200,
  forks_count: 10,
  language: "Go",
  topics: ["cli"],
  homepage: null,
  default_branch: "main",
  pushed_at: new Date().toISOString(),
  archived: false,
  fork: false,
  license: { spdx_id: "MIT", name: "MIT License" },
  owner: { login: "someone", type: "User" },
  ...over,
});

describe("candidate filter", () => {
  it("keeps a real project", () => {
    expect(rejectReason(repo())).toBeNull();
  });

  it("drops lists, courses, templates, big companies and unlicensed repos", () => {
    expect(rejectReason(repo({ name: "awesome-go", description: "A curated list of awesome Go frameworks" }))).toMatch(/list/);
    expect(rejectReason(repo({ description: "Complete roadmap to become a backend developer" }))).toMatch(/list/);
    expect(rejectReason(repo({ topics: ["template"] }))).toMatch(/template/);
    expect(rejectReason(repo({ owner: { login: "microsoft", type: "Organization" } }))).toMatch(/big-company/);
    expect(rejectReason(repo({ license: null }))).toBe("no license");
    expect(rejectReason(repo({ archived: true }))).toBe("archived");
    expect(rejectReason(repo({ description: "日志查看工具，支持多种格式和过滤" }))).toMatch(/English/);
    expect(rejectReason(repo({ name: "learn-go-with-tests", description: "Learn Go with test-driven development" }))).toMatch(/list/);
  });

  it("drops crypto and offensive-security tools", () => {
    expect(rejectReason(repo({ description: "A JavaScript cryptocurrency trading API" }))).toMatch(/crypto/);
    expect(rejectReason(repo({ topics: ["osint"] }))).toMatch(/crypto/);
    expect(rejectReason(repo({ description: "ALL IN ONE Hacking Tool For Hackers" }))).toMatch(/offensive/);
    expect(rejectReason(repo({ description: "The Rogue Access Point Framework", topics: ["phishing", "wifi"] }))).toMatch(/offensive/);
  });
});

describe("README visuals", () => {
  const ref = { owner: "someone", repo: "tool", branch: "main", readmePath: "README.md" };
  const body = "Some words about the tool. ".repeat(80);
  it("spots a GIF/video demo, screenshots, or neither", () => {
    expect(readmeVisuals(`# tool\n\n![demo](docs/demo.gif)\n\n${body}`, ref)).toBe("video");
    expect(readmeVisuals(`# tool\n\n![screenshot](docs/screen.png)\n\n${body}`, ref)).toBe("images");
    expect(readmeVisuals(`# tool\n\n${body}`, ref)).toBe("none");
  });
  it("ignores badges and rejects thin READMEs", () => {
    expect(readmeVisuals(`# tool\n\n[![CI](https://img.shields.io/badge/ci-passing-green)](https://x.y)\n\n${body}`, ref)).toBe("none");
    expect(readmeVisuals("# tool\n\nTiny.", ref)).toBeNull();
  });
});

describe("feed order", () => {
  const entry = (repo: string, topic: string, score: number, visuals: StackEntry["visuals"] = "video"): StackEntry => ({
    repo, url: `https://github.com/${repo}`, stars: 1000, language: null, topic, visuals, score, foundAt: "", status: "new",
  });
  it("takes turns between topics, best first, and puts README-only repos last", () => {
    const order = feedOrder([entry("a/1", "rust", 30), entry("a/2", "rust", 35), entry("b/1", "cli", 31), entry("c/1", "cli", 9, "none")]);
    expect(order.map((e) => e.repo)).toEqual(["b/1", "a/2", "a/1", "c/1"]);
  });
  it("alternates well-known repos and smaller gems", () => {
    const gem = (r: string, t: string, s: number) => ({ ...entry(r, t, s), band: "gem" as const });
    const known = (r: string, t: string, s: number) => ({ ...entry(r, t, s), band: "known" as const });
    const order = feedOrder([known("k/1", "cli", 33), known("k/2", "cli", 32), gem("g/1", "cli", 28), gem("g/2", "cli", 27)]);
    expect(order.map((e) => e.repo)).toEqual(["k/1", "g/1", "k/2", "g/2"]);
  });

  it("puts tools people use first and libraries/SDKs last", () => {
    const order = feedOrder([
      { ...entry("lib/1", "rust", 40), fit: "plumbing" },
      entry("old/1", "rust", 35),
      { ...entry("app/1", "cli", 20, "images"), fit: "tool" },
    ]);
    expect(order.map((e) => e.repo)).toEqual(["app/1", "old/1", "lib/1"]);
  });

  it("tells tools from plumbing", () => {
    expect(audienceFit("A full-featured download manager.")).toBe("tool");
    expect(audienceFit("Browser extension that simplifies the GitHub interface")).toBe("tool");
    expect(audienceFit("Official Sentry SDKs for JavaScript")).toBe("plumbing");
    expect(audienceFit("A powerful cross-platform UI toolkit for building native-quality apps")).toBe("plumbing");
    expect(audienceFit("Make videos programmatically", ["library"])).toBe("plumbing");
    expect(audienceFit("Fast and extensible web server with automatic HTTPS")).toBe("neutral");
  });

  it("scores visuals above stars", () => {
    expect(scoreCandidate(repo({ stargazers_count: 900 }), "video")).toBeGreaterThan(scoreCandidate(repo({ stargazers_count: 90_000 }), "images"));
  });
});

describe("drip", () => {
  it("tops #review-queue up to the target, never more than is ready", () => {
    expect(dripCount(7, 20, 4)).toBe(0);
    expect(dripCount(1, 20, 4)).toBe(3);
    expect(dripCount(0, 2, 4)).toBe(2);
  });
  it("treats limits and outages as temporary", () => {
    expect(isTemporary("Groq request failed (HTTP 429).")).toBe(true);
    expect(isTemporary("GitHub API rate limit hit. Resets at 13:00.")).toBe(true);
    expect(isTemporary("The model never returned a usable script in 4 attempts.")).toBe(false);
  });
});
