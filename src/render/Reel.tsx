import React from "react";
import { AbsoluteFill, Audio, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";
import type { ReelProps, SceneId } from "./types";
import { Captions } from "./components/Captions";
import { Gags, cameraTransform } from "./components/Gags";
import { demoLayout } from "./layout";
import { SafeAreaOverlay } from "./components/Brand";
import { Hook } from "./scenes/Hook";
import { Demo } from "./scenes/Demo";
import { WhatItIs } from "./scenes/WhatItIs";
import { Builder } from "./scenes/Builder";
import { EndCard } from "./scenes/EndCard";
import { C } from "./theme";

const SCENES: Record<SceneId, React.FC<{ props: ReelProps }>> = {
  hook: Hook,
  demo: Demo,
  what: WhatItIs,
  builder: Builder,
  end: EndCard,
};

/** Music sits low under the voice the whole way and fades out at the end (level picked by ear). */
function musicVolume(frame: number, props: ReelProps): number {
  const { totalFrames, fps } = props.timing;
  const level = 0.09;
  const fadeOut = interpolate(frame, [totalFrames - fps * 1.2, totalFrames], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const fadeIn = interpolate(frame, [0, fps * 0.5], [0, 1], { extrapolateRight: "clamp" });
  return level * fadeOut * fadeIn;
}

export const Reel: React.FC<ReelProps> = (props) => {
  const { scenes } = props.timing;
  const frame = useCurrentFrame();
  const camera = cameraTransform(frame, props.gags ?? [], props.timing.fps);
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg }}>
      <AbsoluteFill style={camera ? { transform: camera, transformOrigin: "50% 45%" } : undefined}>
        {(Object.keys(SCENES) as SceneId[]).map((id) => {
          const Scene = SCENES[id];
          return (
            <Sequence key={id} name={id} from={scenes[id].from} durationInFrames={scenes[id].duration}>
              <Scene props={props} />
            </Sequence>
          );
        })}
      </AbsoluteFill>
      <Gags gags={props.gags ?? []} demo={{ from: scenes.demo.from, to: scenes.demo.from + scenes.demo.duration, captionCenterY: demoLayout(props).captionCenterY }} />
      <Captions words={props.captions} demo={{ from: scenes.demo.from, to: scenes.demo.from + scenes.demo.duration, centerY: demoLayout(props).captionCenterY }} />
      <Audio src={staticFile(props.audio.vo)} />
      {props.audio.music ? <Audio src={staticFile(props.audio.music)} volume={(f) => musicVolume(f, props)} loop /> : null}
      {props.debugSafeArea ? <SafeAreaOverlay /> : null}
    </AbsoluteFill>
  );
};
