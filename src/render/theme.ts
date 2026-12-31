import type React from "react";
import { brand, video } from "../config/brand";

export const C = brand.colors;
export const W = video.width;
export const H = video.height;

/** Text-safe box: platform UI covers the bottom 20% and right 15%. Media may extend past it; text may not. */
export const SAFE = {
  left: video.safe.left,
  right: Math.round(W * (1 - video.safe.rightFraction)), // 918
  top: video.safe.top,
  bottom: Math.round(H * (1 - video.safe.bottomFraction)), // 1536
};
export const SAFE_WIDTH = SAFE.right - SAFE.left;

/** Vertical layout shared by all scenes. */
export const LAYOUT = {
  /** Headline zone (hook / caption beat / titles). */
  headlineTop: 150,
  headlineBottom: 590,
  /** Word-by-word captions, upper-middle. */
  captionCenterY: 735,
  /** Media zone. */
  mediaTop: 840,
  mediaBottom: 1790,
  /**
   * Media cards, the terminal and the README card end here. Visuals may go past SAFE.bottom (text
   * may not): measured platform overlays cover the bottom 280px (Instagram Reels: account name +
   * caption), 250px (TikTok) and 180px (YouTube Shorts), so everything above y=1640 stays visible.
   */
  mediaCardBottom: 1630,
  /** Demo scene: the slowly scrolling README card covers the top... */
  stripTop: 150,
  stripBottom: 462,
  /** ...and the caption beat pill (with its step dots) sits under it. */
  pillTop: 480,
  pillBottom: 640,
};

export const FONT = `"Nunito", "Segoe UI", system-ui, sans-serif`;
export const MONO = `"JetBrains Mono", Consolas, monospace`;

export function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, "")}k`;
  return String(n);
}

/** GitHub linguist colours for common languages. */
const LANG_COLORS: Record<string, string> = {
  TypeScript: "#3178c6",
  JavaScript: "#f1e05a",
  Python: "#3572A5",
  Go: "#00ADD8",
  Rust: "#dea584",
  Java: "#b07219",
  Kotlin: "#A97BFF",
  Swift: "#F05138",
  "C++": "#f34b7d",
  C: "#555555",
  "C#": "#178600",
  Ruby: "#701516",
  PHP: "#4F5D95",
  Dart: "#00B4AB",
  Shell: "#89e051",
  Zig: "#ec915c",
  Elixir: "#6e4a7e",
  Haskell: "#5e5086",
  Lua: "#000080",
  Vue: "#41b883",
  Svelte: "#ff3e00",
  HTML: "#e34c26",
  CSS: "#563d7c",
  Nix: "#7e7eff",
};
export const languageColor = (lang: string | null): string => (lang && LANG_COLORS[lang]) || C.muted;

/** Strong outline + shadow so white text reads over any video. */
export const outlinedText = (strokePx: number): React.CSSProperties => ({
  WebkitTextStroke: `${strokePx}px ${C.bg}`,
  paintOrder: "stroke fill",
  textShadow: "0 8px 28px rgba(0,0,0,0.55)",
});
export const brandTagline = brand.tagline;
