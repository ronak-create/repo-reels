import React from "react";
import { AbsoluteFill, Img, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type { ReelProps } from "../types";
import { Backdrop } from "../components/Media";
import { C, FONT, LAYOUT, SAFE, SAFE_WIDTH, formatCount, languageColor, outlinedText } from "../theme";

const AVATAR = 400;
const CX = SAFE.left + SAFE_WIDTH / 2;

/** Scene 4: "Shipped by <name>": the developer gets the spotlight. */
export const Builder: React.FC<{ props: ReelProps }> = ({ props }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = (delay: number) => spring({ frame: frame - delay, fps, config: { damping: 13, stiffness: 160 } });
  const { builder, repo } = props;
  const handle = builder.twitter ? `@${builder.twitter}` : `@${builder.login}`;

  return (
    <AbsoluteFill style={{ fontFamily: FONT }}>
      <Backdrop media={null} />
      {/* Name in the headline zone. */}
      <div style={{ position: "absolute", left: SAFE.left, width: SAFE_WIDTH, top: LAYOUT.headlineTop, height: LAYOUT.headlineBottom - LAYOUT.headlineTop, display: "flex", flexDirection: "column", justifyContent: "flex-end", alignItems: "center", textAlign: "center", opacity: pop(0), transform: `translateY(${(1 - pop(0)) * -30}px)` }}>
        <div style={{ fontSize: 36, fontWeight: 800, letterSpacing: 6, textTransform: "uppercase", color: C.accent, marginBottom: 14 }}>Shipped by</div>
        <div style={{ fontSize: builder.name.length > 16 ? 84 : 104, fontWeight: 900, lineHeight: 1.02, color: C.offWhite, ...outlinedText(8) }}>{builder.name}</div>
      </div>

      {/* Avatar with an accent ring. */}
      <div style={{ position: "absolute", left: CX - AVATAR / 2, top: LAYOUT.mediaTop, width: AVATAR, height: AVATAR, transform: `scale(${0.6 + 0.4 * pop(4)})`, opacity: pop(4) }}>
        <div style={{ position: "absolute", inset: -26, borderRadius: "50%", background: `radial-gradient(circle, ${C.accent}73, transparent 70%)` }} />
        <div style={{ position: "absolute", inset: 0, borderRadius: "50%", padding: 10, background: `conic-gradient(from ${frame * 2}deg, ${C.accent}, ${C.accent}99, ${C.accent})` }}>
          {builder.avatar ? (
            <Img src={staticFile(builder.avatar)} style={{ width: "100%", height: "100%", borderRadius: "50%", objectFit: "cover", border: `8px solid ${C.bg}`, boxSizing: "border-box" }} />
          ) : (
            <div style={{ width: "100%", height: "100%", borderRadius: "50%", background: C.surfaceHi }} />
          )}
        </div>
      </div>

      {/* Handle + stats, kept above the bottom 20%. */}
      <div style={{ position: "absolute", left: SAFE.left, width: SAFE_WIDTH, top: LAYOUT.mediaTop + AVATAR + 40, display: "flex", flexDirection: "column", alignItems: "center", gap: 26, opacity: pop(10), transform: `translateY(${(1 - pop(10)) * 30}px)` }}>
        <div style={{ fontSize: 48, fontWeight: 800, color: C.offWhite }}>{handle}</div>
        <div style={{ display: "flex", gap: 18, fontSize: 38, fontWeight: 800, color: C.offWhite }}>
          <span style={{ background: C.surfaceHi, borderRadius: 999, padding: "10px 28px" }}>★ {formatCount(repo.stars)}</span>
          {repo.language ? (
            <span style={{ background: C.surfaceHi, borderRadius: 999, padding: "10px 28px", display: "flex", alignItems: "center", gap: 14 }}>
              <span style={{ width: 24, height: 24, borderRadius: 12, background: languageColor(repo.language) }} />
              {repo.language}
            </span>
          ) : null}
        </div>
      </div>
    </AbsoluteFill>
  );
};
