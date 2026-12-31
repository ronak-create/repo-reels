import React, { useMemo } from "react";
import { AbsoluteFill, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { CaptionWordProp } from "../types";
import { C, FONT, LAYOUT, SAFE, SAFE_WIDTH, outlinedText } from "../theme";

const MAX_WORDS_PER_PAGE = 3;
/** A pause this long starts a new caption page. */
const PAUSE_MS = 350;

interface Page {
  words: CaptionWordProp[];
  startMs: number;
  endMs: number;
}

/** Group words into short pages: max 3 words, break after punctuation or a pause. */
export function buildPages(words: CaptionWordProp[]): Page[] {
  const pages: Page[] = [];
  let cur: CaptionWordProp[] = [];
  const flush = () => {
    if (cur.length) pages.push({ words: cur, startMs: cur[0]!.startMs, endMs: cur.at(-1)!.endMs });
    cur = [];
  };
  words.forEach((w, i) => {
    cur.push(w);
    const next = words[i + 1];
    const endsClause = /[.,!?;:]["')\]]?$/.test(w.text);
    if (cur.length >= MAX_WORDS_PER_PAGE || endsClause || !next || next.startMs - w.endMs > PAUSE_MS) flush();
  });
  // Each page stays up until the next one starts (no flicker in short gaps), or briefly after its last word.
  return pages.map((p, i) => ({ ...p, endMs: pages[i + 1] ? Math.min(pages[i + 1]!.startMs, p.endMs + 600) : p.endMs + 400 }));
}

/** Caption size by page length: ~16 characters fit one line at 88px, ~21 at 72px. */
export const captionFontSize = (text: string): number => (text.length <= 16 ? 88 : text.length <= 21 ? 76 : 66);

/** Trailing commas/periods look noisy in big captions; keep ? and !. */
const displayWord = (t: string) => t.replace(/[.,;:]+$/, "");

/** `demo`: the demo scene's frame span and caption position (its layout depends on the media). */
export const Captions: React.FC<{ words: CaptionWordProp[]; demo?: { from: number; to: number; centerY: number } }> = ({ words, demo }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pages = useMemo(() => buildPages(words), [words]);
  const ms = (frame / fps) * 1000;
  const page = pages.find((p) => ms >= p.startMs && ms < p.endMs);
  if (!page) return null;

  const pageStartFrame = Math.round((page.startMs / 1000) * fps);
  const pop = spring({ frame: frame - pageStartFrame, fps, config: { damping: 14, stiffness: 220, mass: 0.6 } });

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          left: SAFE.left,
          width: SAFE_WIDTH,
          top: demo && frame >= demo.from && frame < demo.to ? demo.centerY : LAYOUT.captionCenterY,
          transform: `translateY(-50%) scale(${0.9 + 0.1 * pop})`,
          opacity: Math.min(1, pop * 1.5),
          textAlign: "center",
          fontFamily: FONT,
          fontWeight: 900,
          // Long pages (e.g. "Interactive rebase takes") would wrap into the pill or the media card.
          fontSize: captionFontSize(page.words.map((w) => displayWord(w.text)).join(" ")),
          lineHeight: 1.08,
          color: C.offWhite,
          ...outlinedText(16),
        }}
      >
        {page.words.map((w, i) => {
          const active = ms >= w.startMs && (i === page.words.length - 1 || ms < page.words[i + 1]!.startMs);
          const spoken = ms >= w.startMs;
          return (
            <span
              key={`${w.startMs}-${i}`}
              style={{
                display: "inline-block",
                margin: "0 12px",
                color: active ? C.accent : C.offWhite,
                opacity: spoken ? 1 : 0.55,
                transform: active ? "scale(1.06)" : "none",
              }}
            >
              {displayWord(w.text)}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
