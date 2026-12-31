import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { continueRender, delayRender, interpolate, useCurrentFrame } from "remotion";
import type { ReadmeBlockProp, ReelProps } from "../types";
import { C, FONT, LAYOUT, MONO, SAFE, SAFE_WIDTH, formatCount } from "../theme";
import { Inline } from "./Brand";

const HEADER_H = 66;
const PAD_X = 34;
/** Scroll speed (px per frame at 30fps ≈ 30px/s: about one line every 1.3s) and the still hold before it starts. */
const SPEED = 1;
const HOLD_FRAMES = 30;
/** How many README blocks after the intro to include: more than any demo scene can scroll through. */
const MAX_BLOCKS = 16;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Demo scene: a README card across the top of the frame. Header: owner/name + stars. Body: the repo
 * description, then the README from its intro onward, scrolling slowly and continuously, so viewers
 * can read what the project is while the demo plays below.
 */
export const ReadmeStrip: React.FC<{ repo: ReelProps["repo"]; readme: ReelProps["readme"]; bottom?: number }> = ({ repo, readme, bottom = LAYOUT.stripBottom }) => {
  const frame = useCurrentFrame();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [contentH, setContentH] = useState(0);
  const [handle] = useState(() => delayRender("Measuring README strip"));

  const blocks = useMemo(() => {
    const intro = readme.blocks.findIndex((b) => b.type === "paragraph");
    const from = intro >= 0 ? intro : 0;
    let list = readme.blocks.slice(from).filter((b): b is Exclude<ReadmeBlockProp, { type: "media" }> => b.type !== "media");
    // The description is shown first; skip the intro when it only repeats it.
    const first = list[0];
    if (repo.description && first?.type === "paragraph") {
      const a = norm(first.text);
      const d = norm(repo.description);
      if (a.includes(d) || d.includes(a)) list = list.slice(1);
    }
    return list.slice(0, MAX_BLOCKS);
  }, [readme, repo.description]);

  useLayoutEffect(() => {
    void document.fonts.ready.then(() => {
      setContentH(bodyRef.current?.scrollHeight ?? 0);
      continueRender(handle);
    });
  }, [handle, blocks]);

  const viewH = bottom - LAYOUT.stripTop - HEADER_H;
  const maxScroll = Math.max(0, contentH - viewH + 30);
  const scroll = Math.min(maxScroll, Math.max(0, frame - HOLD_FRAMES) * SPEED);
  const enter = interpolate(frame, [0, 12], [0, 1], { extrapolateRight: "clamp" });

  const text: React.CSSProperties = { fontSize: 28, lineHeight: 1.42, color: "#D6D3CC", marginBottom: 18 };
  const renderBlock = (b: Exclude<ReadmeBlockProp, { type: "media" }>, i: number) => {
    switch (b.type) {
      case "heading":
        return <div key={i} style={{ fontSize: b.depth <= 2 ? 34 : 30, fontWeight: 900, color: C.offWhite, margin: "8px 0 10px", lineHeight: 1.2 }}><Inline text={b.text} /></div>;
      case "paragraph":
        return <div key={i} style={text}><Inline text={b.text} /></div>;
      case "quote":
        return <div key={i} style={{ ...text, borderLeft: `5px solid ${C.green}`, paddingLeft: 18, fontStyle: "italic" }}><Inline text={b.text} /></div>;
      case "list":
        return (
          <div key={i} style={text}>
            {b.items.map((item, k) => (
              <div key={k} style={{ display: "flex", gap: 14, marginBottom: 6 }}>
                <span style={{ color: C.accent, fontWeight: 900, minWidth: 22 }}>{b.ordered ? `${k + 1}.` : "•"}</span>
                <span><Inline text={item} /></span>
              </div>
            ))}
          </div>
        );
      case "code":
        return (
          <pre key={i} style={{ fontFamily: MONO, fontSize: 22, lineHeight: 1.45, background: "#0B0D11", color: "#E6E1D6", borderRadius: 14, padding: "14px 18px", margin: "0 0 18px", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
            {b.text.split("\n").slice(0, 6).join("\n")}
          </pre>
        );
    }
  };

  return (
    <div
      style={{
        position: "absolute",
        left: SAFE.left,
        top: LAYOUT.stripTop,
        width: SAFE_WIDTH,
        height: bottom - LAYOUT.stripTop,
        borderRadius: 28,
        overflow: "hidden",
        background: C.surface,
        boxShadow: "0 24px 70px rgba(0,0,0,0.55), 0 0 0 2px rgba(250,247,240,0.07)",
        fontFamily: FONT,
        opacity: enter,
        transform: `translateY(${(1 - enter) * -20}px)`,
      }}
    >
      <div style={{ height: HEADER_H, display: "flex", alignItems: "center", gap: 14, padding: `0 ${PAD_X}px`, borderBottom: `2px solid ${C.surfaceHi}`, fontSize: 32, fontWeight: 900, color: C.offWhite }}>
        <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          <span style={{ color: "rgba(250,247,240,0.55)" }}>{repo.owner}/</span>
          {repo.name}
        </span>
        <span style={{ marginLeft: "auto", fontSize: 26, fontWeight: 800, background: C.surfaceHi, borderRadius: 999, padding: "3px 16px", whiteSpace: "nowrap" }}>★ {formatCount(repo.stars)}</span>
      </div>
      <div
        style={{
          position: "relative",
          height: viewH,
          overflow: "hidden",
          maskImage: "linear-gradient(180deg, transparent 0, #000 18px, #000 calc(100% - 44px), transparent 100%)",
          WebkitMaskImage: "linear-gradient(180deg, transparent 0, #000 18px, #000 calc(100% - 44px), transparent 100%)",
        }}
      >
        <div ref={bodyRef} style={{ padding: `20px ${PAD_X}px 0`, transform: `translateY(${-scroll}px)` }}>
          {repo.description ? <div style={{ fontSize: 31, fontWeight: 800, lineHeight: 1.3, color: C.offWhite, marginBottom: 18 }}>{repo.description}</div> : null}
          {blocks.map(renderBlock)}
        </div>
      </div>
    </div>
  );
};
