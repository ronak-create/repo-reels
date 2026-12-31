import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Easing, Img, continueRender, delayRender, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type { ReadmeBlockProp, ReelMedia, ReelProps } from "../types";
import { C, FONT, LAYOUT, MONO, SAFE, SAFE_WIDTH } from "../theme";
import { Inline } from "./Brand";

/** Card position: the media zone, under the captions, down to where platform overlays start. */
export const DOC_TOP = LAYOUT.mediaTop;
const DOC_BOTTOM = LAYOUT.mediaCardBottom;
const PAD = 56;
const INNER_W = SAFE_WIDTH - PAD * 2;
/** Where (inside the card) the focused block comes to rest. */
const FOCUS_Y = 70;
const TRANSITION_FRAMES = 16;
const MAX_MEDIA_H = 400;

interface Stop {
  /** Index of the block that anchors this stop (-1 = doc header). */
  block: number;
  /** Blocks that stay bright at this stop. */
  bright: Set<number>;
  scale: number;
  focus: number;
}

/** Map each block to the blocks of its section (heading until the next heading of same or higher level). */
function sectionOf(blocks: ReadmeBlockProp[], headingIdx: number): Set<number> {
  const h = blocks[headingIdx];
  const depth = h?.type === "heading" ? h.depth : 9;
  const out = new Set<number>([headingIdx]);
  for (let i = headingIdx + 1; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (b.type === "heading" && b.depth <= depth) break;
    out.add(i);
  }
  return out;
}

/**
 * The README in our own styled card with a camera that holds on key blocks.
 * Default (What it is scene): intro, then each highlighted section.
 * `focus` (Tier R demo/hook): hold on these blocks instead (indices into readme.blocks), gliding in
 * from `from` at the start so consecutive beats read as one continuous scroll; `instant` skips that.
 */
export const ReadmeDoc: React.FC<{ readme: ReelProps["readme"]; media: ReelMedia[]; focus?: number[]; from?: number | null; instant?: boolean }> = ({
  readme,
  media,
  focus,
  from = null,
  instant = false,
}) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const refs = useRef<Array<HTMLDivElement | null>>([]);
  const [tops, setTops] = useState<number[] | null>(null);
  const [handle] = useState(() => delayRender("Measuring README layout"));

  // Only render up to a few blocks past the last highlight: keeps the DOM small.
  const { blocks, stops, fromStop } = useMemo(() => {
    // Project logos repeat the title shown above the card; skip them.
    const keep = (b: ReadmeBlockProp) => b.type !== "media" || media.some((m) => m.id === b.mediaId && m.role !== "logo");
    const origIdx = readme.blocks.map((b, i) => (keep(b) ? i : -1)).filter((i) => i >= 0);
    const all = origIdx.map((i) => readme.blocks[i]!);
    // readme.blocks index → index in `all` (-1 = doc header).
    const local = (orig: number | null) => (orig === null || orig < 0 ? -1 : origIdx.indexOf(orig));
    // Top of the README: the title and intro stay bright.
    const introEnd = all.findIndex((b) => b.type === "paragraph");
    const top: Stop = { block: -1, bright: new Set(all.map((_, k) => k).filter((k) => k <= introEnd)), scale: 1.0, focus: 0 };
    const stopAt = (i: number): Stop =>
      i < 0 ? top : all[i]!.type === "heading" ? { block: i, bright: sectionOf(all, i), scale: 1.08, focus: FOCUS_Y } : { block: i, bright: new Set([i]), scale: 1.04, focus: FOCUS_Y };
    if (focus?.length) {
      const idxs = focus.map(local);
      const fromIdx = from === null ? null : local(from);
      const needed = [...idxs, fromIdx ?? -1].map((i) => (i >= 0 ? Math.max(...sectionOf(all, i)) : 0));
      const blocks = all.slice(0, Math.min(all.length, Math.max(...needed) + 4));
      return { blocks, stops: idxs.map(stopAt), fromStop: fromIdx === null || instant ? null : stopAt(fromIdx) };
    }
    const hlIdx = readme.highlights
      .map((h) => all.findIndex((b) => b.type === "heading" && b.text === h))
      .filter((i) => i >= 0)
      .sort((a, b) => a - b);
    const lastNeeded = hlIdx.length ? Math.max(...hlIdx.map((i) => Math.max(...sectionOf(all, i)))) : Math.min(all.length - 1, 12);
    const blocks = all.slice(0, Math.min(all.length, lastNeeded + 4));
    const introIdx = blocks.findIndex((b) => b.type === "paragraph");
    const stops: Stop[] = [{ block: introIdx, bright: new Set(introIdx >= 0 ? [introIdx] : []), scale: 1.0, focus: FOCUS_Y }];
    for (const i of hlIdx) stops.push({ block: i, bright: sectionOf(blocks, i), scale: 1.08, focus: FOCUS_Y });
    return { blocks, stops, fromStop: null as Stop | null };
  }, [readme, media, focus, from, instant]);

  useLayoutEffect(() => {
    // Measure after web fonts load, or heading positions would be off.
    void document.fonts.ready.then(() => {
      setTops(refs.current.map((el) => el?.offsetTop ?? 0));
      continueRender(handle);
    });
  }, [handle, blocks]);

  // Camera: hold on each stop, ease between them, drift slowly while holding.
  const per = durationInFrames / stops.length;
  const idx = Math.min(stops.length - 1, Math.floor(frame / per));
  const local = frame - idx * per;
  const yOf = (s: Stop) => (s.block < 0 ? 0 : (tops?.[s.block] ?? 0));
  const translateFor = (s: Stop) => s.focus - yOf(s) * s.scale;
  const cur = stops[idx]!;
  const prev = idx === 0 ? (fromStop ?? cur) : stops[idx - 1]!;
  const t = idx === 0 && !fromStop ? 1 : interpolate(local, [0, TRANSITION_FRAMES], [0, 1], { extrapolateRight: "clamp", easing: Easing.inOut(Easing.cubic) });
  const drift = -Math.max(0, local - TRANSITION_FRAMES) * 0.4;
  const scale = prev.scale + (cur.scale - prev.scale) * t;
  const translate = translateFor(prev) + (translateFor(cur) - translateFor(prev)) * t + drift;
  const brightness = (i: number) => {
    const inCur = cur.bright.has(i) ? 1 : 0.32;
    const inPrev = prev.bright.has(i) ? 1 : 0.32;
    return inPrev + (inCur - inPrev) * t;
  };
  const accent = cur.block >= 0 ? cur.block : null;

  const blockStyle: React.CSSProperties = { fontSize: 30, lineHeight: 1.45, color: "#D6D3CC", marginBottom: 26 };
  const renderBlock = (b: ReadmeBlockProp, i: number): React.ReactNode => {
    switch (b.type) {
      case "heading": {
        const size = b.depth <= 1 ? 52 : b.depth === 2 ? 44 : 36;
        return (
          <div style={{ position: "relative", fontSize: size, fontWeight: 900, color: C.offWhite, margin: `${b.depth <= 2 ? 44 : 28}px 0 18px`, lineHeight: 1.15, paddingBottom: b.depth <= 2 ? 12 : 0, borderBottom: b.depth <= 2 ? `2px solid ${C.surfaceHi}` : "none" }}>
            {accent === i ? <div style={{ position: "absolute", left: -PAD + 14, top: 4, bottom: b.depth <= 2 ? 16 : 4, width: 10, borderRadius: 5, background: C.accent, opacity: t }} /> : null}
            <Inline text={b.text} />
          </div>
        );
      }
      case "paragraph":
        return <div style={blockStyle}><Inline text={b.text} /></div>;
      case "quote":
        return <div style={{ ...blockStyle, borderLeft: `6px solid ${C.green}`, paddingLeft: 24, fontStyle: "italic" }}><Inline text={b.text} /></div>;
      case "list":
        return (
          <div style={blockStyle}>
            {b.items.map((item, k) => (
              <div key={k} style={{ display: "flex", gap: 18, marginBottom: 10 }}>
                <span style={{ color: C.accent, fontWeight: 900, minWidth: 28 }}>{b.ordered ? `${k + 1}.` : "•"}</span>
                <span><Inline text={item} /></span>
              </div>
            ))}
          </div>
        );
      case "code":
        return (
          <pre style={{ fontFamily: MONO, fontSize: 24, lineHeight: 1.5, background: "#0B0D11", color: "#E6E1D6", borderRadius: 18, padding: "22px 26px", margin: "0 0 26px", whiteSpace: "pre-wrap", wordBreak: "break-word", border: `2px solid ${C.surfaceHi}` }}>
            {b.text}
          </pre>
        );
      case "media": {
        const m = media.find((x) => x.id === b.mediaId)!;
        const src = m.kind === "video" ? m.poster : m.file;
        if (!src) return null;
        const h = Math.min(MAX_MEDIA_H, (INNER_W * m.height) / Math.max(1, m.width));
        const w = Math.min(INNER_W, (h * m.width) / Math.max(1, m.height));
        return (
          <div style={{ height: h, marginBottom: 26, display: "flex", justifyContent: "center" }}>
            <Img src={staticFile(src)} style={{ width: w, height: h, borderRadius: 14, objectFit: "contain" }} />
          </div>
        );
      }
    }
  };

  return (
    <div
      style={{
        position: "absolute",
        left: SAFE.left,
        top: DOC_TOP,
        width: SAFE_WIDTH,
        height: DOC_BOTTOM - DOC_TOP,
        borderRadius: 32,
        overflow: "hidden",
        background: C.surface,
        boxShadow: "0 30px 90px rgba(0,0,0,0.6), 0 0 0 2px rgba(250,247,240,0.07)",
        fontFamily: FONT,
      }}
    >
      <div style={{ position: "absolute", left: 0, top: 0, width: SAFE_WIDTH, padding: PAD, boxSizing: "border-box", transformOrigin: "top center", transform: `translateY(${translate}px) scale(${scale})` }}>
        {blocks.map((b, i) => (
          <div key={i} ref={(el) => void (refs.current[i] = el)} style={{ opacity: brightness(i) }}>
            {renderBlock(b, i)}
          </div>
        ))}
      </div>
      {/* Fade the bottom edge so the cut-off text looks intentional. */}
      <div style={{ position: "absolute", left: 0, bottom: 0, width: "100%", height: 140, background: `linear-gradient(180deg, transparent, ${C.surface})` }} />
    </div>
  );
};
