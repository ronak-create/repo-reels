import { keywords, stem } from "../lib/text.js";
import type { ReelProps, SceneId } from "./types.js";

/**
 * Light script/scene sync checks (warnings, never errors): the builder should be named while the
 * builder card is on screen, and each caption beat's idea should be spoken during the demo.
 */
export function syncWarnings(props: ReelProps): string[] {
  const { fps, scenes } = props.timing;
  const spokenIn = (id: SceneId) => {
    const from = (scenes[id].from / fps) * 1000;
    const to = ((scenes[id].from + scenes[id].duration) / fps) * 1000;
    return props.captions.filter((w) => w.startMs >= from - 150 && w.startMs < to);
  };
  const range = (id: SceneId) => `${(scenes[id].from / fps).toFixed(1)}-${((scenes[id].from + scenes[id].duration) / fps).toFixed(1)}s`;
  const quote = (words: ReelProps["captions"]) => {
    const text = words.map((w) => w.text).join(" ");
    return text.length > 70 ? `${text.slice(0, 67)}…` : text;
  };
  const warnings: string[] = [];

  const builderWords = spokenIn("builder");
  const builderStems = new Set(builderWords.flatMap((w) => [w.text, ...w.text.split(/[-/]/)].map(stem)));
  const nameTokens = [...props.builder.name.split(/\s+/), props.builder.login, props.builder.twitter ?? ""].map(stem).filter((t) => t.length > 2);
  if (!nameTokens.some((t) => builderStems.has(t))) {
    warnings.push(`Builder scene (${range("builder")}) doesn't mention ${props.builder.name}; the voice says: "${quote(builderWords)}"`);
  }

  const demoWords = spokenIn("demo");
  // Split hyphenated words the same way beat keywords are split ("cherry-pick" -> cherry, pick).
  const demoStems = new Set(demoWords.flatMap((w) => [w.text, ...w.text.split(/[-/]/)].map(stem)));
  for (const beat of props.demo.map((d) => d.beat)) {
    const keys = [...keywords(beat)];
    if (keys.length && !keys.some((k) => demoStems.has(k))) {
      warnings.push(`Caption beat "${beat}": none of its keywords (${keys.join(", ")}) are spoken during the demo (${range("demo")}).`);
    }
  }
  return warnings;
}
