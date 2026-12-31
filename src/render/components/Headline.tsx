import React from "react";
import { spring, useCurrentFrame, useVideoConfig } from "remotion";
import { C, FONT, LAYOUT, SAFE, SAFE_WIDTH, outlinedText } from "../theme";

/**
 * Big bold line in the headline zone (top of frame, text-safe width), bottom-aligned so it sits
 * just above the captions. `visibleFromStart` skips the entrance so it's readable on frame 0.
 */
export const Headline: React.FC<{
  text: string;
  size?: number;
  kicker?: string;
  visibleFromStart?: boolean;
}> = ({ text, size = 96, kicker, visibleFromStart = false }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = visibleFromStart ? 1 : spring({ frame, fps, config: { damping: 16, stiffness: 180 } });
  // Shrink long lines so they fit in at most 3 lines.
  const fontSize = text.length > 42 ? size * 0.78 : text.length > 28 ? size * 0.9 : size;
  return (
    <div
      style={{
        position: "absolute",
        left: SAFE.left,
        width: SAFE_WIDTH,
        top: LAYOUT.headlineTop,
        height: LAYOUT.headlineBottom - LAYOUT.headlineTop,
        display: "flex",
        flexDirection: "column",
        justifyContent: "flex-end",
        alignItems: "center",
        textAlign: "center",
        fontFamily: FONT,
        transform: `translateY(${(1 - s) * -30}px)`,
        opacity: s,
      }}
    >
      {kicker ? (
        <div style={{ fontSize: 34, fontWeight: 800, letterSpacing: 4, textTransform: "uppercase", color: C.accent, marginBottom: 18 }}>{kicker}</div>
      ) : null}
      <div style={{ fontSize, fontWeight: 900, lineHeight: 1.04, color: C.offWhite, ...outlinedText(10) }}>{text}</div>
    </div>
  );
};

/** A caption beat: bold label in an accent-coloured pill under the README strip, with a small step counter. */
export const BeatPill: React.FC<{ text: string; index: number; total: number; top?: number; bottom?: number }> = ({ text, index, total, top = LAYOUT.pillTop, bottom = LAYOUT.pillBottom }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame, fps, config: { damping: 13, stiffness: 190 } });
  return (
    <div
      style={{
        position: "absolute",
        left: SAFE.left,
        width: SAFE_WIDTH,
        top,
        height: bottom - top,
        display: "flex",
        flexDirection: "column",
        justifyContent: "flex-end",
        alignItems: "center",
        fontFamily: FONT,
        paddingBottom: 20,
        boxSizing: "border-box",
      }}
    >
      {total > 1 ? (
        <div style={{ display: "flex", gap: 12, marginBottom: 22, opacity: s }}>
          {Array.from({ length: total }, (_, i) => (
            <div key={i} style={{ width: i === index ? 46 : 16, height: 16, borderRadius: 8, background: i === index ? C.offWhite : "rgba(250,247,240,0.3)" }} />
          ))}
        </div>
      ) : null}
      <div
        style={{
          background: C.accent,
          color: C.offWhite,
          fontWeight: 900,
          fontSize: text.length > 26 ? 52 : 60,
          lineHeight: 1.1,
          padding: "20px 40px",
          borderRadius: 28,
          textAlign: "center",
          maxWidth: SAFE_WIDTH,
          boxShadow: `0 18px 50px ${C.accent}66`,
          transform: `scale(${0.7 + 0.3 * s}) rotate(${(1 - s) * -4}deg)`,
          opacity: s,
        }}
      >
        {text}
      </div>
    </div>
  );
};
