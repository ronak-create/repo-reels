import React from "react";
import { AbsoluteFill, Easing, Img, Loop, OffthreadVideo, interpolate, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type { ReelMedia } from "../types";
import { C, LAYOUT, SAFE, SAFE_WIDTH } from "../theme";

/**
 * Plays a video (looping if the scene outlasts it) or shows an image, filling its box with `fit`.
 * `kenBurns` adds a slow pan/zoom to still images.
 */
export const MediaView: React.FC<{
  media: ReelMedia;
  trimBeforeSec?: number;
  fit?: "contain" | "cover";
  kenBurns?: boolean;
  /** Which Ken Burns move to use (cycles through KEN_BURNS). */
  variant?: number;
  style?: React.CSSProperties;
}> = ({ media, trimBeforeSec = 0, fit = "contain", kenBurns = false, variant = 0, style }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const fill: React.CSSProperties = { width: "100%", height: "100%", objectFit: fit, ...style };

  if (media.kind === "video") {
    const trimFrames = Math.round(trimBeforeSec * fps);
    const clipFrames = Math.max(1, Math.floor(media.duration * fps) - trimFrames);
    const clip = (
      <Loop durationInFrames={clipFrames}>
        <OffthreadVideo src={staticFile(media.file)} muted trimBefore={trimFrames} style={fill} />
      </Loop>
    );
    if (!media.crop) return clip;
    // Scale the full frame up so the crop box fills this box, then shift the box into view.
    const { x, y, w, h } = media.crop;
    return (
      <div style={{ position: "relative", width: "100%", height: "100%", overflow: "hidden" }}>
        <div style={{ position: "absolute", left: `${(-x / w) * 100}%`, top: `${(-y / h) * 100}%`, width: `${(media.width / w) * 100}%`, height: `${(media.height / h) * 100}%` }}>{clip}</div>
      </div>
    );
  }
  if (!kenBurns) return <Img src={staticFile(media.file)} style={fill} />;
  const kb = KEN_BURNS[variant % KEN_BURNS.length]!;
  const t = interpolate(frame, [0, durationInFrames], [0, 1], { extrapolateRight: "clamp", easing: Easing.inOut(Easing.sin) });
  const lerp = (a: number, b: number) => a + (b - a) * t;
  return (
    <Img
      src={staticFile(media.file)}
      style={{ ...fill, transformOrigin: kb.origin, transform: `translate(${lerp(kb.x[0], kb.x[1])}%, ${lerp(kb.y[0], kb.y[1])}%) scale(${lerp(kb.scale[0], kb.scale[1])})` }}
    />
  );
};

/** Ken Burns moves: slow zooms and pans in different directions, so repeated screenshots feel distinct. */
const KEN_BURNS: Array<{ scale: [number, number]; x: [number, number]; y: [number, number]; origin: string }> = [
  { scale: [1.0, 1.14], x: [0, 0], y: [0, 0], origin: "50% 35%" },
  { scale: [1.16, 1.16], x: [-5, 5], y: [0, 0], origin: "50% 50%" },
  { scale: [1.2, 1.04], x: [0, 0], y: [0, 0], origin: "30% 30%" },
  { scale: [1.16, 1.16], x: [5, -5], y: [2, -2], origin: "50% 50%" },
  { scale: [1.04, 1.2], x: [0, 0], y: [0, 0], origin: "70% 60%" },
];

/**
 * Size a media card to fit the media zone without distortion. It stays clear of the platform
 * buttons (right) and the account name / caption overlay (bottom, see LAYOUT.mediaCardBottom).
 */
export function cardSize(media: ReelMedia, maxW = SAFE_WIDTH, maxH = LAYOUT.mediaCardBottom - LAYOUT.mediaTop): { width: number; height: number } {
  const aspect = media.crop ? media.crop.w / Math.max(1, media.crop.h) : media.width / Math.max(1, media.height);
  let width = maxW;
  let height = width / aspect;
  if (height > maxH) {
    height = maxH;
    width = height * aspect;
  }
  return { width: Math.round(width), height: Math.round(height) };
}

/** The media in a rounded card, centred in the media zone, with a soft entrance. */
export const MediaCard: React.FC<{ media: ReelMedia; trimBeforeSec?: number; kenBurns?: boolean; variant?: number; enterFrame?: number; top?: number }> = ({
  media,
  trimBeforeSec,
  kenBurns,
  variant,
  enterFrame = 0,
  top = LAYOUT.mediaTop,
}) => {
  const frame = useCurrentFrame();
  const { width, height } = cardSize(media);
  const t = interpolate(frame - enterFrame, [0, 10], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <div
      style={{
        position: "absolute",
        left: SAFE.left + (SAFE_WIDTH - width) / 2,
        top,
        width,
        height,
        borderRadius: 28,
        overflow: "hidden",
        background: C.surface,
        boxShadow: `0 30px 80px rgba(0,0,0,0.55), 0 0 0 3px rgba(250,247,240,0.08)`,
        transform: `translateY(${(1 - t) * 40}px) scale(${0.96 + 0.04 * t})`,
        opacity: t,
      }}
    >
      <MediaView media={media} trimBeforeSec={trimBeforeSec} kenBurns={kenBurns} variant={variant} fit={kenBurns ? "cover" : "contain"} />
    </div>
  );
};

/** Full-frame blurred, darkened copy of the media: fills the 9:16 frame behind a landscape card. */
export const Backdrop: React.FC<{ media: ReelMedia | null; trimBeforeSec?: number }> = ({ media, trimBeforeSec }) => (
  <AbsoluteFill style={{ backgroundColor: C.bg }}>
    {media ? (
      <AbsoluteFill style={{ filter: "blur(48px) saturate(1.3)", transform: "scale(1.25)", opacity: 0.38 }}>
        <MediaView media={media} trimBeforeSec={trimBeforeSec} fit="cover" />
      </AbsoluteFill>
    ) : null}
    <AbsoluteFill
      style={{
        background: `radial-gradient(ellipse at 50% 0%, ${C.accent}2E, transparent 55%), linear-gradient(180deg, rgba(15,17,21,0.55) 0%, rgba(15,17,21,0.2) 45%, rgba(15,17,21,0.75) 100%)`,
      }}
    />
  </AbsoluteFill>
);
