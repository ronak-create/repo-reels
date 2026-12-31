import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SpecSchema, type Spec } from "../src/spec/schema.js";
import { buildScriptPrompt, readmeExcerpt } from "../src/script/prompt.js";
import type { ChatMessage, ScriptWriterProvider } from "../src/script/provider.js";
import { mishears } from "../src/captions/align.js";
import { audioProblems, checkDraft, joinScript, parseDraft, pronunciationProbe, wordsSaidWrong, type DraftScript } from "../src/script/validate.js";
import { writeScript } from "../src/script/write.js";

const spec = (slug: string): Spec => SpecSchema.parse(JSON.parse(readFileSync(`test/fixtures/specs/${slug}.json`, "utf8")));

const lazygit: DraftScript = {
  hook: "Git, but you'll actually enjoy it",
  captionBeats: ["Stage single lines", "Rebase without the pain", "Cherry-pick in one key"],
  script: {
    hook: "Someone built a Git tool you'll actually enjoy.",
    features: "Want to stage just one line? Press space. Messy history? Interactive rebase takes a few keystrokes. You can even cherry-pick commits, which, honestly, we respect.",
    what: "It's called lazygit, a terminal UI that shows your branches, commits, and changes at a glance, so you stop memorizing commands.",
    builder: "It was built by Jesse Duffield, and it's open source, written in Go.",
    cta: "Link's in the comments.",
  },
  pronunciations: { lazygit: "lazy git" },
};
const names = { builderNames: ["Jesse Duffield", "jesseduffield"] };

describe("checkDraft", () => {
  it("passes the hand-written lazygit script", () => {
    expect(checkDraft(lazygit, names)).toEqual([]);
  });
  it("flags a beat that isn't spoken, a missing builder, and symbols", () => {
    const bad: DraftScript = {
      ...lazygit,
      captionBeats: [...lazygit.captionBeats.slice(0, 2), "Bisect bugs fast"],
      script: { ...lazygit.script, builder: "It's open source and written in Go, with love 💙.", cta: "See github.com/x." },
    };
    const problems = checkDraft(bad, names);
    expect(problems.some((p) => p.includes(`"Bisect bugs fast"`))).toBe(true);
    expect(problems.some((p) => p.startsWith("script.builder must name"))).toBe(true);
    expect(problems.filter((p) => p.includes("URL, symbol")).length).toBe(2);
  });
  it("flags a script that runs long, and features that run past the middle", () => {
    const long = { ...lazygit, script: { ...lazygit.script, what: `${lazygit.script.what} It keeps every common Git action one key away, from staging to stashing to pushing, all inside one calm window.` } };
    expect(checkDraft(long, names).some((p) => p.includes("words in total"))).toBe(true);
    const frontHeavy = { ...lazygit, script: { ...lazygit.script, features: `${lazygit.script.features} It shows every branch at once.`, what: "It's called lazygit, a terminal UI for Git commands that saves you time." } };
    expect(checkDraft(frontHeavy, names).some((p) => p.includes("end near the middle"))).toBe(true);
  });
});

describe("parseDraft", () => {
  it("reads JSON wrapped in a code fence and drops no-op pronunciations", () => {
    const d = parseDraft("```json\n" + JSON.stringify({ ...lazygit, pronunciations: { lazygit: "lazy git", Go: "Go" } }) + "\n```");
    expect(typeof d).toBe("object");
    expect((d as DraftScript).pronunciations).toEqual({ lazygit: "lazy git" });
    expect(joinScript(d as DraftScript).split(/\s+/).length).toBe(71);
  });
  it("explains what's wrong with an unusable answer", () => {
    expect(parseDraft("Sure! Here is your script.")).toMatch(/not a JSON object/);
    expect(parseDraft(JSON.stringify({ hook: "x", captionBeats: [], script: { hook: "a." } }))).toMatch(/script\.features/);
  });
  it("turns typographic punctuation into plain ASCII", () => {
    const fancy = { ...lazygit, captionBeats: ["Cross‑platform", "No “internet”"], script: { ...lazygit.script, what: "It’s called jq—a fast command‑line JSON processor…" } };
    const d = parseDraft(JSON.stringify(fancy)) as DraftScript;
    expect(d.captionBeats).toEqual(["Cross-platform", 'No "internet"']);
    expect(d.script.what).toBe("It's called jq, a fast command-line JSON processor...");
  });
  it("allows two questions but not four (fzf: 63 words ran 33s)", () => {
    expect(checkDraft(lazygit, { builderNames: ["Jesse Duffield"] }).join("\n")).not.toMatch(/questions/);
    const fzf = { ...lazygit, script: { ...lazygit.script, features: "Portable? One binary, no fuss. Fast? Millions of items in milliseconds. Programmable? Hook events. Stage lines? Rebase? Cherry-pick." } };
    expect(checkDraft(fzf, { builderNames: ["Jesse Duffield"] }).join("\n")).toMatch(/asks 5 questions.*at most 2/);
  });

  it("flags spoken CLI flags and an on-screen hook that repeats the spoken one", () => {
    const bad = { ...lazygit, hook: "Someone built a Git tool you'll actually enjoy", script: { ...lazygit.script, features: lazygit.script.features.replace("Press space.", "Press space or pass -w.") } };
    const problems = checkDraft(bad, { builderNames: ["Jesse Duffield"] }).join("\n");
    expect(problems).toMatch(/flag "-w"/);
    expect(problems).toMatch(/repeats script\.hook/);
    expect(checkDraft({ ...lazygit, script: { ...lazygit.script, what: "A cross-platform, built-in tool, ten-x faster." } }, { builderNames: ["Jesse Duffield"] }).join("\n")).not.toMatch(/flag/);
  });
});

describe("buildScriptPrompt", () => {
  it("gives the model the facts, the README and the visuals, within budget", () => {
    const s = spec("jqlang-jq");
    const [system, user] = buildScriptPrompt(s);
    expect(system!.content).toMatch(/ONLY facts/);
    expect(user!.content).toContain("Command-line JSON processor");
    expect(user!.content).toContain(`the jqlang team`);
    expect(user!.content).toMatch(/scrolls through the README/);
    // A very long README is cut to the word budget.
    const long = { ...s, readme: { ...s.readme, blocks: Array.from({ length: 40 }, () => ({ type: "paragraph" as const, text: "word ".repeat(100).trim() })) } };
    expect(readmeExcerpt(long).split(/\s+/).length).toBeLessThanOrEqual(1500);
  });
  it("lists the demo clips' README sections so beats can match them", () => {
    expect(buildScriptPrompt(spec("jesseduffield-lazygit"))[1]!.content).toContain(`"Interactive Rebase"`);
  });
  it("on a Remake with a note, shows the previous script and what to change", () => {
    const s = spec("jesseduffield-lazygit");
    const plain = buildScriptPrompt(s)[1]!.content;
    const remade = buildScriptPrompt(s, { feedback: "  Punchier hook, mention custom commands.  " })[1]!.content;
    expect(plain).not.toContain("This is a rewrite");
    expect(remade.startsWith(plain)).toBe(true);
    expect(remade).toContain(s.voiceoverScript);
    expect(remade).toContain('"""\nPunchier hook, mention custom commands.\n"""');
    expect(buildScriptPrompt(s, { feedback: "   " })[1]!.content).toBe(plain);
  });
});

describe("writeScript", () => {
  it("sends the problems back and keeps the draft that passes", async () => {
    const seen: ChatMessage[][] = [];
    const answers = [JSON.stringify({ ...lazygit, script: { ...lazygit.script, builder: "It's open source, written in Go." } }), JSON.stringify(lazygit)];
    const fake: ScriptWriterProvider = {
      id: "fake",
      defaultModel: "m",
      available: () => true,
      ensureReady: async () => undefined,
      completeJson: async ({ messages }) => {
        seen.push([...messages]);
        return answers[seen.length - 1]!;
      },
    };
    const result = await writeScript(spec("jesseduffield-lazygit"), { writers: [{ provider: fake, model: "m" }] });
    expect(result.problems).toEqual([]);
    expect(result.attempts).toBe(2);
    expect(result.draft.script.builder).toContain("Jesse Duffield");
    expect(seen[1]!.at(-1)!.content).toMatch(/script\.builder must name the builder/);
  });

  it("carries the conversation over to the next provider when one fails", async () => {
    const down: ScriptWriterProvider = {
      id: "down",
      defaultModel: "a",
      available: () => true,
      ensureReady: async () => undefined,
      completeJson: async () => {
        throw new Error("HTTP 503");
      },
    };
    const backup: ScriptWriterProvider = { ...down, id: "backup", completeJson: async () => JSON.stringify(lazygit) };
    const fallbacks: string[] = [];
    const result = await writeScript(spec("jesseduffield-lazygit"), {
      writers: [{ provider: down, model: "a" }, { provider: backup, model: "b" }],
      onFallback: (failed, error, next) => fallbacks.push(`${failed} -> ${next} (${error})`),
    });
    expect(fallbacks).toEqual(["down: a -> backup: b (HTTP 503)"]);
    expect(result.writtenBy).toBe("backup: b");
    expect(result.problems).toEqual([]);
    // With nothing left to fall back to, the error surfaces.
    await expect(writeScript(spec("jesseduffield-lazygit"), { writers: [{ provider: down, model: "a" }] })).rejects.toThrow("HTTP 503");
  });

  it("listens to drafts that pass the text checks and asks for a shorter one when it runs long", async () => {
    const answers = [JSON.stringify(lazygit), JSON.stringify(lazygit)];
    const seen: ChatMessage[][] = [];
    const fake: ScriptWriterProvider = {
      id: "fake",
      defaultModel: "m",
      available: () => true,
      ensureReady: async () => undefined,
      completeJson: async ({ messages }) => {
        seen.push([...messages]);
        return answers[seen.length - 1]!;
      },
    };
    const durations = [36, 29.5];
    const listened: number[] = [];
    const result = await writeScript(spec("jesseduffield-lazygit"), {
      writers: [{ provider: fake, model: "m" }],
      listen: async () => ({ durationSec: durations[listened.push(1) - 1]!, mishears: [] }),
    });
    expect(listened.length).toBe(2);
    expect(seen[1]!.at(-1)!.content).toMatch(/runs 36\.0 seconds.*from 71 to about 60 words.*features 25 \(25-35\)/);
    expect(result.problems).toEqual([]);
    expect(result.heard?.durationSec).toBe(29.5);
  });

  it("prefers a draft that is slightly long over one that failed the text checks", async () => {
    const answers = [JSON.stringify({ ...lazygit, captionBeats: ["Stage single lines", "Teleport branches"] }), JSON.stringify(lazygit), JSON.stringify(lazygit)];
    let n = 0;
    const fake: ScriptWriterProvider = { id: "fake", defaultModel: "m", available: () => true, ensureReady: async () => undefined, completeJson: async () => answers[n++]! };
    const result = await writeScript(spec("jesseduffield-lazygit"), {
      writers: [{ provider: fake, model: "m" }],
      maxAttempts: 3,
      listen: async () => ({ durationSec: 31.4, mishears: [] }),
    });
    expect(result.heard?.durationSec).toBe(31.4);
    expect(result.draft.captionBeats).toEqual(lazygit.captionBeats);
    expect(result.problems).toHaveLength(1);
  });

  it("keeps writing when listening fails", async () => {
    const fake: ScriptWriterProvider = { id: "fake", defaultModel: "m", available: () => true, ensureReady: async () => undefined, completeJson: async () => JSON.stringify(lazygit) };
    const errors: string[] = [];
    const result = await writeScript(spec("jesseduffield-lazygit"), {
      writers: [{ provider: fake, model: "m" }],
      listen: async () => {
        throw new Error("whisper.cpp not found");
      },
      onListenError: (e) => errors.push(e),
    });
    expect(errors).toEqual(["whisper.cpp not found"]);
    expect(result.problems).toEqual([]);
  });
});

describe("audioProblems", () => {
  it("flags lone symbols and real mishears, not whisper spelling variants", () => {
    const problems = audioProblems(
      {
        durationSec: 28,
        mishears: [
          { word: "?", heardAs: "(missing)" },
          { word: "stdin.", heardAs: "in." },
          { word: "Duffield.", heardAs: "Dufield." },
          // Homophones: same sound, whisper's spelling.
          { word: "Fish,", heardAs: "phish," },
          { word: "Choi,", heardAs: "Choy," },
          // An ending glued on from the next word (landable: "the fix lives in ...").
          { word: "fix", heardAs: "fixed" },
        ],
      },
      lazygit,
    );
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/lone symbol "\?"/);
    expect(problems[1]).toMatch(/"stdin" so unclearly that it was heard as "in\."/);
  });
  it("is quiet for a voice-over that fits", () => {
    expect(audioProblems({ durationSec: 30.9, mishears: [] }, lazygit)).toEqual([]);
  });
});

describe("pronunciation vetting", () => {
  it("finds the words the voice gets wrong on its own (real Kokoro + whisper probe)", () => {
    const words = ["JSON", "jq", "LocalSend", "GitHub", "stdin", "lazygit", "macOS", "TUI", "npm"];
    const probe = pronunciationProbe(words);
    expect(probe).toBe("First, JSON. Next, jq. Then, LocalSend. Also, GitHub. Plus, stdin. And, lazygit. First, macOS. Next, TUI. Then, npm. Done.");
    // What whisper heard when Kokoro read that probe (2026-10-05).
    const heard = "First JSON, next jq, then local send, also github, plus asteedin. And laserjet, first Mac OS, next 2e, then NPM, done."
      .split(" ")
      .map((text, i) => ({ text, startMs: i * 300, endMs: i * 300 + 250 }));
    expect([...wordsSaidWrong(words, mishears(probe, undefined, heard))]).toEqual(["stdin", "lazygit", "TUI"]);
  });

  it("drops entries the voice doesn't need before listening", async () => {
    const draft = { ...lazygit, script: { ...lazygit.script, what: "It's called lazygit, a terminal UI that shows your branches, commits, and JSON diffs at a glance, so you stop memorizing commands." } };
    const withPron = { ...draft, pronunciations: { lazygit: "lazy git", JSON: "J S O N", Haskell: "Has kell" } };
    const fake: ScriptWriterProvider = { id: "fake", defaultModel: "m", available: () => true, ensureReady: async () => undefined, completeJson: async () => JSON.stringify(withPron) };
    const vetted: Array<Record<string, string>> = [];
    const dropped: Array<[string, string]> = [];
    const result = await writeScript(spec("jesseduffield-lazygit"), {
      writers: [{ provider: fake, model: "m" }],
      vetPronunciations: async (p) => {
        vetted.push(p);
        return { kept: { lazygit: p.lazygit! }, dropped: ["JSON"] };
      },
      onPronunciationsDropped: (d) => dropped.push(...d),
      listen: async () => ({ durationSec: 29, mishears: [] }),
    });
    // Only entries the script actually says are vetted ("Haskell" isn't said).
    expect(vetted).toEqual([{ lazygit: "lazy git", JSON: "J S O N" }]);
    expect(dropped).toEqual([["JSON", "J S O N"]]);
    expect(result.draft.pronunciations).toEqual({ lazygit: "lazy git" });
  });
});
