/** Crude stemmer for fuzzy keyword matching: "staging lines" ~ "Stage individual lines". */
export const stem = (w: string): string =>
  w
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/(ing|ed|es|s)$/, "");

const STOP = new Set(
  ["the", "a", "an", "in", "on", "of", "to", "and", "or", "with", "without", "your", "you", "one", "for", "it", "is", "just", "any", "all", "no", "not", "by", "at", "as", "be", "this", "that", "its"].map(stem),
);

/** Meaningful stemmed words of a phrase (stop words and 1-letter tokens dropped). */
export function keywords(s: string): Set<string> {
  return new Set(
    s
      .split(/[\s/-]+/)
      .map(stem)
      .filter((t) => t.length > 1 && !STOP.has(t)),
  );
}

/** Whole sentences of `text`, as many as `fits` allows (at least the first, clipped with "…"). */
export function leadingSentences(text: string, fits: (s: string) => boolean): string {
  const sentences = text.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g)?.map((s) => s.trim()) ?? [text];
  let out = "";
  for (const s of sentences) {
    const next = out ? `${out} ${s}` : s;
    if (!fits(next)) break;
    out = next;
  }
  if (out) return out;
  let clipped = sentences[0]!;
  while (clipped.length > 1 && !fits(`${clipped}…`)) clipped = clipped.slice(0, clipped.lastIndexOf(" ") > 0 ? clipped.lastIndexOf(" ") : -1);
  return `${clipped.trimEnd()}…`;
}

/**
 * A person's name typed all lowercase on GitHub ("jane doe") reads as a typo on screen:
 * capitalise each word. Single lowercase words are usually brands ("jqlang") and stay as is.
 */
export function builderDisplayName(name: string): string {
  const words = name.trim().split(/\s+/);
  if (words.length < 2 || name !== name.toLowerCase() || !/[a-z]/.test(name)) return name.trim();
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}
