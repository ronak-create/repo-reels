import { describe, expect, it } from "vitest";
import { otherBots } from "../src/discord/instance.js";
import { errorText, failureBody } from "../src/discord/modlog.js";
import { UserError } from "../src/lib/log.js";

describe("otherBots", () => {
  // Shapes seen on Windows: pnpm, its tsx launcher, and the node child that runs the bot.
  const procs = [
    { pid: 100, commandLine: `"C:\\Program Files\\nodejs\\node.exe" "C:\\pnpm\\pnpm.cjs" discord:bot` },
    { pid: 101, commandLine: `node "C:\\Repo_Distribution\\node_modules\\tsx\\dist\\cli.mjs" src/discord/bot.ts` },
    { pid: 102, commandLine: `"C:\\Program Files\\nodejs\\node.exe" --require ./preflight.cjs --import file:///loader.mjs src/discord/bot.ts` },
    { pid: 200, commandLine: `node "C:\\Repo_Distribution\\node_modules\\tsx\\dist\\cli.mjs" src\\discord\\bot.ts --replace` },
    { pid: 201, commandLine: `node --import file:///loader.mjs src\\discord\\bot.ts --replace` },
    { pid: 300, commandLine: `node node_modules/tsx/dist/cli.mjs src/discord/cli.ts review jqlang-jq` },
    { pid: 301, commandLine: `node node_modules/tsx/dist/cli.mjs src/discord/bot.tsx` },
  ];

  it("finds an older bot (launcher and child) but not this one or other commands", () => {
    expect(otherBots(procs, { pid: 201, ppid: 200 }).map((p) => p.pid)).toEqual([101, 102]);
  });

  it("finds an orphaned child whose launcher is gone", () => {
    expect(otherBots(procs.filter((p) => p.pid !== 101), { pid: 201, ppid: 200 }).map((p) => p.pid)).toEqual([102]);
  });

  it("finds nothing when this is the only bot", () => {
    expect(otherBots(procs.filter((p) => p.pid >= 200), { pid: 201, ppid: 200 })).toEqual([]);
  });
});

describe("failure text for #mod-log", () => {
  it("shows a UserError's message and hint without a stack", () => {
    const err = new UserError("reels/x/out.mp4 doesn't exist yet.", "Render it first: pnpm reel render x");
    expect(errorText(err)).toBe("reels/x/out.mp4 doesn't exist yet.\nRender it first: pnpm reel render x");
    expect(failureBody(err)).toBe(errorText(err));
  });

  it("adds a few stack frames for unexpected errors", () => {
    const err = new Error("Interaction has already been acknowledged.");
    err.stack = `Error: Interaction has already been acknowledged.\n${Array.from({ length: 8 }, (_, n) => `    at frame${n} (file.js:${n}:1)`).join("\n")}`;
    const body = failureBody(err).split("\n");
    expect(body[0]).toBe("Interaction has already been acknowledged.");
    expect(body.slice(1)).toEqual(["at frame0 (file.js:0:1)", "at frame1 (file.js:1:1)", "at frame2 (file.js:2:1)", "at frame3 (file.js:3:1)", "at frame4 (file.js:4:1)"]);
  });

  it("handles non-Error values", () => {
    expect(failureBody("socket hang up")).toBe("socket hang up");
  });
});
