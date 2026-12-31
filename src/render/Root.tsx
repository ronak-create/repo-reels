import React from "react";
import { Composition, staticFile, type CalculateMetadataFunction } from "remotion";
import { loadFont } from "@remotion/fonts";
import { brand, video } from "../config/brand";
import { Reel } from "./Reel";
import type { ReelProps } from "./types";

// Fonts are served from the reel's public dir (copied there from assets/brand/fonts before rendering).
for (const f of brand.font.files) {
  void loadFont({ family: brand.font.family, url: staticFile(`brand/fonts/${f.file}`), weight: f.weight });
}
void loadFont({ family: "JetBrains Mono", url: staticFile("brand/fonts/jetbrains-mono-latin-500-normal.woff2"), weight: "500" });
void loadFont({ family: "JetBrains Mono", url: staticFile("brand/fonts/jetbrains-mono-latin-700-normal.woff2"), weight: "700" });

const calculateMetadata: CalculateMetadataFunction<ReelProps> = ({ props }) => ({
  durationInFrames: props.timing.totalFrames,
  fps: props.timing.fps,
});

/** Placeholder props so the composition type-checks; real props always come from render.ts. */
const PLACEHOLDER: ReelProps = {
  timing: {
    fps: video.fps,
    totalFrames: 300,
    voEndFrame: 270,
    scenes: {
      hook: { from: 0, duration: 60 },
      demo: { from: 60, duration: 60 },
      what: { from: 120, duration: 60 },
      builder: { from: 180, duration: 60 },
      end: { from: 240, duration: 60 },
    },
  },
  tier: "A",
  hook: "Your hook here",
  hookMediaId: null,
  hookTrimSec: 0,
  hookCommand: null,
  hookReadmeBlock: null,
  demo: [],
  repo: { name: "repo", fullName: "owner/repo", owner: "owner", description: null, stars: 0, language: null },
  builder: { name: "Builder", login: "owner", twitter: null, avatar: null },
  media: [],
  readme: { intro: null, highlights: [], blocks: [] },
  terminal: null,
  captions: [],
  gags: [],
  audio: { vo: "audio/vo.wav", music: null },
  brand: { logo: null, fontsDir: "brand/fonts" },
  debugSafeArea: false,
};

export const RemotionRoot: React.FC = () => (
  <Composition
    id="Reel"
    component={Reel}
    width={video.width}
    height={video.height}
    fps={video.fps}
    durationInFrames={PLACEHOLDER.timing.totalFrames}
    defaultProps={PLACEHOLDER}
    calculateMetadata={calculateMetadata}
  />
);
