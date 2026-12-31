import React from "react";
import { interpolate, useCurrentFrame } from "remotion";
import type { ReelProps } from "../types";
import { C, FONT, LAYOUT, SAFE, SAFE_WIDTH, formatCount } from "../theme";

/**
 * Glanceable repo context for a Tier R demo (whose main card is already the README), in the band
 * above the beat pill:
 * owner/name + stars, and the repo description (at most two lines), so viewers know what they're
 * looking at without waiting for the narrator.
 */
export const RepoHeader: React.FC<{ repo: ReelProps["repo"] }> = ({ repo }) => {
  const frame = useCurrentFrame();
  const t = interpolate(frame, [0, 12], [0, 1], { extrapolateRight: "clamp" });
  return (
    <div
      style={{
        position: "absolute",
        left: SAFE.left,
        width: SAFE_WIDTH,
        top: LAYOUT.stripTop,
        height: LAYOUT.stripBottom - LAYOUT.stripTop,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "center",
        textAlign: "center",
        fontFamily: FONT,
        opacity: t,
        transform: `translateY(${(1 - t) * -16}px)`,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 38, fontWeight: 900, color: C.offWhite }}>
        <span>
          <span style={{ color: "rgba(250,247,240,0.55)" }}>{repo.owner}/</span>
          {repo.name}
        </span>
        <span style={{ fontSize: 28, fontWeight: 800, background: C.surfaceHi, borderRadius: 999, padding: "4px 18px" }}>★ {formatCount(repo.stars)}</span>
      </div>
      {repo.description ? (
        <div
          style={{
            marginTop: 14,
            fontSize: 34,
            fontWeight: 700,
            lineHeight: 1.25,
            color: "#CFCBC2",
            display: "-webkit-box",
            WebkitLineClamp: 2,
            WebkitBoxOrient: "vertical",
            overflow: "hidden",
          }}
        >
          {repo.description}
        </div>
      ) : null}
    </div>
  );
};
