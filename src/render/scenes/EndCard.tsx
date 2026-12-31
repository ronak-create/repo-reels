import React from "react";
import { AbsoluteFill, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { ReelProps } from "../types";
import { Logo } from "../components/Brand";
import { Backdrop } from "../components/Media";
import { C, FONT, SAFE, SAFE_WIDTH, brandTagline } from "../theme";

const CX = SAFE.left + SAFE_WIDTH / 2;
const LOGO = 360;

/** Scene 5: logo, repo name, call to action. */
export const EndCard: React.FC<{ props: ReelProps }> = ({ props }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pop = (delay: number) => spring({ frame: frame - delay, fps, config: { damping: 14, stiffness: 150 } });
  const row: React.CSSProperties = { position: "absolute", left: SAFE.left, width: SAFE_WIDTH, textAlign: "center", fontFamily: FONT };

  return (
    <AbsoluteFill>
      <Backdrop media={null} />
      <div style={{ position: "absolute", left: CX - LOGO / 2, top: 170, transform: `scale(${0.7 + 0.3 * pop(0)}) rotate(${(1 - pop(0)) * -12}deg)`, opacity: pop(0) }}>
        <Logo src={props.brand.logo} size={LOGO} />
      </div>
      <div style={{ ...row, top: 850, opacity: pop(5), transform: `translateY(${(1 - pop(5)) * 30}px)` }}>
        <div style={{ fontSize: props.repo.name.length > 14 ? 96 : 128, fontWeight: 900, color: C.offWhite, lineHeight: 1 }}>{props.repo.name}</div>
        <div style={{ fontSize: 40, fontWeight: 800, color: C.muted, marginTop: 18 }}>github.com/{props.repo.fullName}</div>
      </div>
      <div style={{ ...row, top: 1130, opacity: pop(10), transform: `scale(${0.85 + 0.15 * pop(10)})` }}>
        <span style={{ display: "inline-block", background: C.accent, color: C.offWhite, fontSize: 50, fontWeight: 900, borderRadius: 999, padding: "22px 52px", boxShadow: `0 20px 60px ${C.accent}73` }}>
          Link in bio / comments
        </span>
      </div>
      <div style={{ ...row, top: 1330, fontSize: 38, fontWeight: 800, color: C.green, opacity: pop(16) }}>{brandTagline}</div>
    </AbsoluteFill>
  );
};
