import type { CaptionWordProp, ReelTiming, SceneId, SceneSpan } from "./types";

/**
 * Target share of the voice-over for each scene, matching the script template in the README
 * (hook ~10 words, features ~30, what it is ~18, who built it ~10, CTA ~5). The end card covers the
 * CTA plus the silent tail.
 */
const SHARES: Array<[SceneId, number]> = [
  ["hook", 0.13],
  ["demo", 0.4],
  ["what", 0.24],
  ["builder", 0.15],
];

const MIN_SEC: Record<SceneId, number> = { hook: 2, demo: 4, what: 3, builder: 2.5, end: 2.5 };

/**
 * Sentence boundaries in the voice-over (ms): the pause after a word ending in . ? or !
 * Scene cuts snap to these so a cut never lands mid-sentence.
 * `skipQuestions` leaves out the pause after a "?": scripts use questions as setups ("Need it
 * narrower? Wrap text to any width."), so a cut there splits the setup from its answer.
 */
export function sentenceBoundaries(words: CaptionWordProp[], opts: { skipQuestions?: boolean } = {}): number[] {
  const end = opts.skipQuestions ? /[.!]["')\]]?$/ : /[.?!]["')\]]?$/;
  const out: number[] = [];
  words.forEach((w, i) => {
    const next = words[i + 1];
    if (next && end.test(w.text)) out.push((w.endMs + next.startMs) / 2);
  });
  return out;
}

export function computeTiming(opts: { voDurationSec: number; tailSec: number; fps: number; captions: CaptionWordProp[] }): ReelTiming {
  const { fps } = opts;
  const voEndFrame = Math.ceil(opts.voDurationSec * fps);
  const totalFrames = voEndFrame + Math.round(opts.tailSec * fps);
  const voMs = opts.voDurationSec * 1000;
  const totalMs = (totalFrames / fps) * 1000;
  const statements = sentenceBoundaries(opts.captions, { skipQuestions: true });
  const boundaries = sentenceBoundaries(opts.captions);
  const lastCutMax = totalMs - MIN_SEC.end * 1000;

  // Each cut goes to the sentence end nearest its target, so no cut lands mid-sentence.
  // Ends after a question are only used when no other sentence end fits.
  // A target with no usable sentence end nearby (one long sentence) keeps its raw time.
  const cuts: number[] = [];
  let share = 0;
  SHARES.forEach(([id, s], k) => {
    share += s;
    const target = share * voMs;
    const prev = cuts.at(-1) ?? 0;
    // Leave room for the scenes still to come.
    const later = SHARES.slice(k + 1).reduce((sum, [lid]) => sum + MIN_SEC[lid] * 1000, 0);
    const max = lastCutMax - later;
    const fits = (b: number) => b - prev >= MIN_SEC[id] * 1000 && b <= max;
    const preferred = statements.filter(fits);
    const options = preferred.length ? preferred : boundaries.filter(fits);
    const snapped = options.sort((a, b) => Math.abs(a - target) - Math.abs(b - target))[0];
    cuts.push(snapped ?? Math.min(Math.max(target, prev + MIN_SEC[id] * 1000), max));
  });

  const toFrame = (ms: number) => Math.round((ms / 1000) * fps);
  const ids: SceneId[] = ["hook", "demo", "what", "builder", "end"];
  const edges = [0, ...cuts.map(toFrame), totalFrames];
  const scenes = {} as Record<SceneId, SceneSpan>;
  ids.forEach((id, i) => {
    scenes[id] = { from: edges[i]!, duration: Math.max(1, edges[i + 1]! - edges[i]!) };
  });
  return { fps, totalFrames, voEndFrame, scenes };
}
