import React from "react";
import { AbsoluteFill, Sequence, useVideoConfig } from "remotion";
import type { ReelMedia, ReelProps, TerminalCommandProp } from "../types";
import { BeatPill } from "../components/Headline";
import { Backdrop, MediaCard } from "../components/Media";
import { ReadmeDoc } from "../components/ReadmeDoc";
import { ReadmeStrip } from "../components/ReadmeStrip";
import { RepoHeader } from "../components/RepoHeader";
import { TYPE_SPEED, Terminal } from "../components/Terminal";
import { demoLayout } from "../layout";

/**
 * The tier-specific visual, shared by the hook and every demo beat:
 * A: video clip · B: screenshot with Ken Burns · C: site scroll recording · D: animated terminal ·
 * R: the README card, scrolled to this beat's block.
 * `variant` varies the Ken Burns move so repeated screenshots don't look identical.
 */
export const DemoVisual: React.FC<{
  props: ReelProps;
  media: ReelMedia | null;
  trimBeforeSec: number;
  command: TerminalCommandProp | null;
  variant: number;
  /** Tier R: README block to show, and the block the previous beat ended on (for a continuous scroll). */
  readmeBlock?: number | null;
  fromBlock?: number | null;
  /** Skip the entrance animation (the hook must be fully visible on frame 0). */
  instant?: boolean;
  /** Media card top edge (the demo scene moves it to fit its layout). */
  mediaTop?: number;
}> = ({ props, media, trimBeforeSec, command, variant, readmeBlock = null, fromBlock = null, instant = false, mediaTop }) => {
  if (props.tier === "R") return <ReadmeDoc readme={props.readme} media={props.media} focus={[readmeBlock ?? -1]} from={fromBlock} instant={instant} />;
  if (props.tier === "D" && command) return <Terminal command={command} title={`~/${props.repo.name}`} instant={instant} startFrame={instant ? -Math.ceil((command.cmd.length * 0.6) / TYPE_SPEED) : 0} />;
  if (!media) return null;
  return <MediaCard media={media} trimBeforeSec={trimBeforeSec} kenBurns={media.kind === "image"} variant={variant} enterFrame={instant ? -30 : 0} top={mediaTop} />;
};

/** Scene 2: README strip on top, then one segment per caption beat below it, each with its own visual. */
export const Demo: React.FC<{ props: ReelProps }> = ({ props }) => {
  const { durationInFrames } = useVideoConfig();
  const n = Math.max(1, props.demo.length);
  const per = Math.floor(durationInFrames / n);
  const layout = demoLayout(props);
  return (
    <AbsoluteFill>
      {props.demo.map((seg, i) => {
        const media = props.media.find((m) => m.id === seg.mediaId) ?? null;
        const from = i * per;
        const duration = i === n - 1 ? durationInFrames - from : per;
        return (
          <Sequence key={i} from={from} durationInFrames={duration} layout="none">
            <AbsoluteFill>
              <Backdrop media={media} trimBeforeSec={seg.trimBeforeSec} />
              <DemoVisual props={props} media={media} trimBeforeSec={seg.trimBeforeSec} command={seg.command} variant={i + 1} readmeBlock={seg.readmeBlock} fromBlock={i === 0 ? props.hookReadmeBlock : props.demo[i - 1]!.readmeBlock} mediaTop={layout.mediaTop} />
              <BeatPill text={seg.beat} index={i} total={n} top={layout.pillTop} bottom={layout.pillBottom} />
            </AbsoluteFill>
          </Sequence>
        );
      })}
      {/* Outside the per-beat sequences, so the README keeps scrolling across beats. Tier R's main card is already the README. */}
      {props.tier === "R" ? <RepoHeader repo={props.repo} /> : <ReadmeStrip repo={props.repo} readme={props.readme} bottom={layout.stripBottom} />}
    </AbsoluteFill>
  );
};
