import React from "react";
import { AbsoluteFill, Img, staticFile } from "remotion";
import { brand } from "../../config/brand";
import { C, FONT, H, SAFE, W } from "../theme";

/** Brand logo. The PNG has an opaque near-black background; `lighten` blends it into our bg. */
export const Logo: React.FC<{ src: string | null; size: number }> = ({ src, size }) =>
  src ? (
    <Img src={staticFile(src)} style={{ width: size, height: size, mixBlendMode: "lighten" }} />
  ) : (
    <div style={{ width: size, height: size, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: FONT, fontWeight: 900, fontSize: size * 0.5, color: C.accent }}>
      {brand.emoji}
    </div>
  );

/** Development overlay: the zones platform UI covers, where no text may go. */
export const SafeAreaOverlay: React.FC = () => (
  <AbsoluteFill style={{ pointerEvents: "none" }}>
    <div style={{ position: "absolute", left: 0, top: SAFE.bottom, width: W, height: H - SAFE.bottom, background: "rgba(255,0,0,0.22)", borderTop: "3px dashed red" }} />
    <div style={{ position: "absolute", left: SAFE.right, top: 0, width: W - SAFE.right, height: SAFE.bottom, background: "rgba(255,0,0,0.22)", borderLeft: "3px dashed red" }} />
  </AbsoluteFill>
);

/** Renders **bold** and `code` inside a plain string. */
export const Inline: React.FC<{ text: string; codeStyle?: React.CSSProperties }> = ({ text, codeStyle }) => (
  <>
    {text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
      if (part.startsWith("**") && part.endsWith("**")) return <strong key={i} style={{ fontWeight: 900, color: C.offWhite }}>{part.slice(2, -2)}</strong>;
      if (part.startsWith("`") && part.endsWith("`") && part.length > 2)
        return (
          <code key={i} style={{ fontFamily: `"JetBrains Mono", monospace`, fontSize: "0.86em", background: C.surfaceHi, padding: "2px 10px", borderRadius: 8, color: C.offWhite, ...codeStyle }}>
            {part.slice(1, -1)}
          </code>
        );
      return <React.Fragment key={i}>{part}</React.Fragment>;
    })}
  </>
);
