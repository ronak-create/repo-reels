import React from "react";
import { AbsoluteFill } from "remotion";
import type { ReelProps } from "../types";
import { Headline } from "../components/Headline";
import { Backdrop } from "../components/Media";
import { DemoVisual } from "./Demo";

/** Scene 1: the best visual + the bold hook line, both fully visible on frame 0 (no logo intro). */
export const Hook: React.FC<{ props: ReelProps }> = ({ props }) => {
  const media = props.media.find((m) => m.id === props.hookMediaId) ?? null;
  return (
    <AbsoluteFill>
      <Backdrop media={media} trimBeforeSec={props.hookTrimSec} />
      <DemoVisual props={props} media={media} trimBeforeSec={props.hookTrimSec} command={props.hookCommand} variant={0} readmeBlock={props.hookReadmeBlock} instant />
      <Headline text={props.hook} size={104} visibleFromStart />
    </AbsoluteFill>
  );
};
