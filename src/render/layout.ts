import type { ReelProps } from "./types";
import { LAYOUT } from "./theme";
import { cardSize } from "./components/Media";

export interface DemoLayout {
  /** README strip (top card) bottom edge. */
  stripBottom: number;
  pillTop: number;
  pillBottom: number;
  captionCenterY: number;
  mediaTop: number;
}

/**
 * Demo scene layout, sized to the reel's media. The pill, captions and media card sit as one stack
 * on the bottom edge of the visible area (LAYOUT.mediaCardBottom); a short (landscape) card frees
 * space, and the README strip on top grows into it instead of leaving a gap under the card.
 * Tiers that draw their own visual (D terminal, R README card) keep the default positions.
 */
export function demoLayout(props: Pick<ReelProps, "tier" | "demo" | "media">): DemoLayout {
  const base: DemoLayout = {
    stripBottom: LAYOUT.stripBottom,
    pillTop: LAYOUT.pillTop,
    pillBottom: LAYOUT.pillBottom,
    captionCenterY: LAYOUT.captionCenterY,
    mediaTop: LAYOUT.mediaTop,
  };
  if (props.tier === "D" || props.tier === "R") return base;
  const heights = props.demo.map((seg) => props.media.find((m) => m.id === seg.mediaId)).filter((m) => m !== undefined).map((m) => cardSize(m).height);
  if (!heights.length) return base;
  const shift = Math.max(0, LAYOUT.mediaCardBottom - LAYOUT.mediaTop - Math.max(...heights));
  return {
    stripBottom: base.stripBottom + shift,
    pillTop: base.pillTop + shift,
    pillBottom: base.pillBottom + shift,
    captionCenterY: base.captionCenterY + shift,
    mediaTop: base.mediaTop + shift,
  };
}
