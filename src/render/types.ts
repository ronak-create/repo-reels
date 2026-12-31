/**
 * Props for the Reel composition. Everything is precomputed in Node (src/render/render.ts) so the
 * template is a pure function of these props: one template renders every reel.
 * All file paths are relative to the reel's public dir (reels/<slug>/), for staticFile().
 */

export type SceneId = "hook" | "demo" | "what" | "builder" | "end";

export interface SceneSpan {
  from: number;
  duration: number;
}

export interface ReelTiming {
  fps: number;
  totalFrames: number;
  /** Frame where the voice-over ends. */
  voEndFrame: number;
  scenes: Record<SceneId, SceneSpan>;
}

export interface CaptionWordProp {
  text: string;
  startMs: number;
  endMs: number;
}

export interface ReelMedia {
  id: string;
  role: "hook" | "demo" | "screenshot" | "logo" | "extra";
  kind: "video" | "image";
  file: string;
  width: number;
  height: number;
  duration: number;
  section: string | null;
  /** Still frame for videos (README scene). */
  poster: string | null;
  /** Part of the video that holds content (source pixels); empty margins around it are cropped away. */
  crop: { x: number; y: number; w: number; h: number } | null;
}

export type ReadmeBlockProp =
  | { type: "heading"; depth: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "code"; lang: string; text: string }
  | { type: "quote"; text: string }
  | { type: "media"; mediaId: string | null };

export interface TerminalCommandProp {
  cmd: string;
  output: string[];
  kind: "install" | "usage";
}

/** One demo segment: a caption beat shown over a clip/visual. */
export interface DemoSegment {
  beat: string;
  /** Media id to show (Tier A/B); null for tiers that draw their own visual. */
  mediaId: string | null;
  /** Seconds into the clip to start from (skips GIF intros). */
  trimBeforeSec: number;
  /** Tier D: the command typed during this beat. */
  command: TerminalCommandProp | null;
  /** Tier R: index into readme.blocks that the README card scrolls to and highlights for this beat. */
  readmeBlock: number | null;
}

/** A joke visual over the reel, from `from` for `duration` frames (src/render/components/Gags.tsx). */
export type GagProp = { from: number; duration: number } & (
  | { type: "emoji"; file: string; motion: "pop" | "bounce" | "shake" | "spin" | "fall" | "rain" | "burst" | "flyby" }
  | { type: "stamp"; text: string }
  | { type: "vs"; nope: string; yep: string }
  | { type: "loading"; label: string; percent: number }
  | { type: "zoom"; text: string | null }
  | { type: "meme"; file: string; caption: string | null; labels: string[]; layout: { x0: number; x1: number; rows: number } | null; width: number; height: number }
  | { type: "photo"; file: string; caption: string | null; credit: string; width: number; height: number }
  | { type: "chart"; ticker: string; label: string; series: number[] }
  | { type: "card"; kind: "notification" | "headline"; title: string; body: string | null }
  | { type: "text"; lines: string[] }
);

export type ReelProps = {
  timing: ReelTiming;
  tier: "A" | "B" | "C" | "D" | "R";
  hook: string;
  /** Visual for the hook scene. */
  hookMediaId: string | null;
  /** Seconds into the hook clip to start from, so frame 0 shows real content. */
  hookTrimSec: number;
  /** Tier D: the command typed in the hook. */
  hookCommand: TerminalCommandProp | null;
  /** Tier R: index into readme.blocks the README card opens on in the hook (-1 = top of the README). */
  hookReadmeBlock: number | null;
  demo: DemoSegment[];
  repo: {
    name: string;
    fullName: string;
    owner: string;
    description: string | null;
    stars: number;
    language: string | null;
  };
  builder: {
    name: string;
    login: string;
    twitter: string | null;
    avatar: string | null;
  };
  media: ReelMedia[];
  readme: {
    intro: string | null;
    highlights: string[];
    blocks: ReadmeBlockProp[];
  };
  terminal: TerminalCommandProp[] | null;
  captions: CaptionWordProp[];
  /** Joke visuals, timed to the words they go with. */
  gags: GagProp[];
  audio: {
    vo: string;
    music: string | null;
  };
  brand: {
    logo: string | null;
    fontsDir: string;
  };
  /** Draw the platform-UI no-text zones (for development stills). */
  debugSafeArea: boolean;
};
