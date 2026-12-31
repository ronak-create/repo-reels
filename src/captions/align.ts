import { applyPronunciations } from "../tts/voiceover.js";
import type { TimedWord } from "./whisper.js";

/** One caption word: exactly as written in the script, timed to the voice-over. */
export interface CaptionWord {
  text: string;
  startMs: number;
  endMs: number;
  /** True when the time was measured by whisper; false when interpolated between neighbours. */
  measured: boolean;
}

export function normalizeWord(w: string): string {
  return w.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** 0..1 character similarity (1 - normalised Levenshtein distance). */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return 1 - prev[b.length]! / Math.max(a.length, b.length);
}

const GAP = 1;
/** Substitution cost: near-identical words (whisper spelling variants) are almost free. */
const subCost = (a: string, b: string): number => 1.6 * (1 - similarity(a, b));

/**
 * Global alignment (Needleman-Wunsch) of what was *spoken* to what whisper *heard*.
 * For each spoken word: `match` is the heard word it reliably matched (or -1); `pair` is the heard
 * word the alignment put in its slot even if dissimilar (a likely mispronunciation), or -1 for a gap.
 */
function alignSequences(spoken: string[], heard: string[]): { match: number[]; pair: number[] } {
  const n = spoken.length;
  const m = heard.length;
  const cost: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 1; i <= n; i++) cost[i]![0] = i * GAP;
  for (let j = 1; j <= m; j++) cost[0]![j] = j * GAP;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      cost[i]![j] = Math.min(cost[i - 1]![j - 1]! + subCost(spoken[i - 1]!, heard[j - 1]!), cost[i - 1]![j]! + GAP, cost[i]![j - 1]! + GAP);
    }
  }
  const match = new Array<number>(n).fill(-1);
  const pair = new Array<number>(n).fill(-1);
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const c = cost[i]![j]!;
    if (Math.abs(c - (cost[i - 1]![j - 1]! + subCost(spoken[i - 1]!, heard[j - 1]!))) < 1e-9) {
      // Only trust the pairing if the words are reasonably alike.
      pair[i - 1] = j - 1;
      if (similarity(spoken[i - 1]!, heard[j - 1]!) >= 0.5) match[i - 1] = j - 1;
      i--;
      j--;
    } else if (Math.abs(c - (cost[i - 1]![j]! + GAP)) < 1e-9) i--;
    else j--;
  }
  return { match, pair };
}

/**
 * Time every word of the script using whisper's word timings.
 *
 * The script is what's displayed (so "lazygit" stays one word); pronunciations define what was
 * spoken ("lazy git"); whisper tells us when. Spoken words are aligned to heard words, unmatched
 * ones are interpolated, then each display word spans its spoken words.
 */
export function alignToScript(script: string, pronunciations: Record<string, string> | undefined, heard: TimedWord[], totalMs: number): CaptionWord[] {
  const display = script.trim().split(/\s+/).filter(Boolean);
  // spoken[k] belongs to display word owner[k].
  const spoken: string[] = [];
  const owner: number[] = [];
  display.forEach((d, i) => {
    for (const s of applyPronunciations(d, pronunciations).split(/\s+/).filter(Boolean)) {
      spoken.push(s);
      owner.push(i);
    }
  });

  const norm = (w: string) => normalizeWord(w) || w.toLowerCase();
  const { match } = alignSequences(spoken.map(norm), heard.map((h) => norm(h.text)));

  // Assign times: measured where matched, then fill runs of unmatched words.
  const times: Array<{ start: number; end: number; measured: boolean } | null> = match.map((j) =>
    j >= 0 ? { start: heard[j]!.startMs, end: heard[j]!.endMs, measured: true } : null,
  );
  // A whisper word matched twice (e.g. "lazygit" heard for "lazy" + "git") must not be double-booked.
  for (let k = 1; k < times.length; k++) {
    if (times[k] && match[k] === match[k - 1]) times[k] = null;
  }

  let k = 0;
  while (k < times.length) {
    if (times[k]) {
      k++;
      continue;
    }
    let e = k;
    while (e < times.length && !times[e]) e++;
    const prev = k > 0 ? times[k - 1]! : null;
    const next = e < times.length ? times[e]! : null;
    let winStart = prev ? prev.end : 0;
    let winEnd = next ? next.start : Math.max(winStart + 300 * (e - k), totalMs);
    const run = spoken.slice(k, e);
    const minNeeded = 120 * run.length;
    // No room between neighbours: one neighbour's heard word really covered this run too
    // ("open-source" heard as one word, matched to "source"). Split that neighbour's span.
    let shareWithPrev = false;
    let shareWithNext = false;
    if (winEnd - winStart < minNeeded) {
      const runNorm = run.map(norm).join("");
      const nextHeard = next && match[e]! >= 0 ? norm(heard[match[e]!]!.text) : "";
      if (next && nextHeard.startsWith(runNorm)) {
        winEnd = next.end;
        shareWithNext = true;
      } else if (prev) {
        winStart = prev.start;
        shareWithPrev = true;
      }
    }
    const weights = (shareWithPrev ? [spoken[k - 1]!, ...run] : shareWithNext ? [...run, spoken[e]!] : run).map((w) => Math.max(1, norm(w).length));
    const total = weights.reduce((a, b) => a + b, 0);
    const span = Math.max(0, winEnd - winStart);
    let t = winStart;
    const slots = weights.map((w) => {
      const s = { start: t, end: t + (span * w) / total };
      t = s.end;
      return s;
    });
    if (shareWithPrev) {
      times[k - 1] = { ...prev!, end: slots[0]!.end };
      slots.shift();
    }
    if (shareWithNext) {
      times[e] = { ...next!, start: Math.round(slots.at(-1)!.start) };
      slots.pop();
    }
    slots.forEach((s, idx) => (times[k + idx] = { start: Math.round(s.start), end: Math.round(s.end), measured: false }));
    k = e;
  }

  return display.map((text, i) => {
    const mine = times.filter((_, idx) => owner[idx] === i) as Array<{ start: number; end: number; measured: boolean }>;
    return {
      text,
      startMs: Math.round(Math.min(...mine.map((m) => m.start))),
      endMs: Math.round(Math.max(...mine.map((m) => m.end))),
      measured: mine.every((m) => m.measured),
    };
  });
}

/** Words whisper heard differently from the script: a hint that the voice mispronounced them. */
export function mishears(script: string, pronunciations: Record<string, string> | undefined, heard: TimedWord[]): Array<{ word: string; heardAs: string }> {
  const spoken = applyPronunciations(script, pronunciations).split(/\s+/).filter(Boolean);
  const norm = (w: string) => normalizeWord(w) || w.toLowerCase();
  const heardNorm = heard.map((h) => norm(h.text));
  const { pair } = alignSequences(spoken.map(norm), heardNorm);
  const spokenNorm = spoken.map(norm);
  const out: Array<{ word: string; heardAs: string }> = [];
  pair.forEach((j, i) => {
    const w = spokenNorm[i]!;
    if (j >= 0 && heardNorm[j] === w) return;
    // Look at heard words around this slot (anchored on neighbours when this word is a gap).
    const anchor = j >= 0 ? j : (pair[i - 1] ?? -1) >= 0 ? pair[i - 1]! : (pair[i + 1] ?? -1);
    const window = anchor < 0 ? [] : [anchor - 1, anchor, anchor + 1].filter((x) => x >= 0 && x < heardNorm.length);
    // Spoken runs of up to 4 words that include this one: "open source", or a spelled-out
    // pronunciation like "J Q lang" that whisper writes as "JQLang".
    const runs: string[] = [];
    for (let a = Math.max(0, i - 3); a <= i; a++) for (let b = i; b <= Math.min(spokenNorm.length - 1, a + 3); b++) runs.push(spokenNorm.slice(a, b + 1).join(""));
    // Fine if words were only split or joined differently: "open source" ↔ "open-source", "cherry-pick" ↔ "cherry" "pick".
    const ok = window.some((x) => {
      const h = heardNorm[x]!;
      const h2 = h + (heardNorm[x + 1] ?? "");
      return runs.includes(h) || h2 === w;
    });
    if (!ok) out.push({ word: spoken[i]!, heardAs: j >= 0 ? heard[j]!.text : "(missing)" });
  });
  return out;
}
