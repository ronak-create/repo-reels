import React from "react";
import { AbsoluteFill, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { ReelProps } from "../types";
import { Backdrop } from "../components/Media";
import { ReadmeDoc } from "../components/ReadmeDoc";
import { C, FONT, LAYOUT, SAFE, SAFE_WIDTH, formatCount, languageColor, outlinedText } from "../theme";

/** Scene 3: repo title up top, then the README in our own styled card with a slow camera over key sections. */
export const WhatItIs: React.FC<{ props: ReelProps }> = ({ props }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = (delay: number) => spring({ frame: frame - delay, fps, config: { damping: 18, stiffness: 150 } });
  const { repo } = props;
  const desc = repo.description && repo.description.length > 90 ? `${repo.description.slice(0, 87).trimEnd()}…` : repo.description;

  return (
    <AbsoluteFill style={{ fontFamily: FONT }}>
      <Backdrop media={null} />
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
          opacity: pop(0),
          transform: `translateY(${(1 - pop(0)) * -24}px)`,
        }}
      >
        <div style={{ fontSize: 34, fontWeight: 800, letterSpacing: 5, color: C.accent, textTransform: "uppercase", marginBottom: 10 }}>What it is</div>
        <div style={{ fontSize: repo.name.length > 14 ? 92 : 112, fontWeight: 900, color: C.offWhite, lineHeight: 1, ...outlinedText(8) }}>{repo.name}</div>
        {desc ? <div style={{ fontSize: 36, fontWeight: 700, color: "#CFCBC2", marginTop: 16, lineHeight: 1.25 }}>{desc}</div> : null}
        <div style={{ display: "flex", gap: 14, marginTop: 20, fontSize: 30, fontWeight: 800, color: C.offWhite }}>
          <span style={{ background: C.surfaceHi, borderRadius: 999, padding: "6px 22px" }}>★ {formatCount(repo.stars)}</span>
          {repo.language ? (
            <span style={{ background: C.surfaceHi, borderRadius: 999, padding: "6px 22px", display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ width: 18, height: 18, borderRadius: 9, background: languageColor(repo.language) }} />
              {repo.language}
            </span>
          ) : null}
        </div>
      </div>
      <div style={{ position: "absolute", inset: 0, transform: `translateY(${(1 - pop(4)) * 80}px)`, opacity: pop(4) }}>
        <ReadmeDoc readme={props.readme} media={props.media} />
      </div>
    </AbsoluteFill>
  );
};
