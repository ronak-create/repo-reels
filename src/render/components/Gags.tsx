import React from "react";
import { AbsoluteFill, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import type { GagProp } from "../types";
import { C, FONT, LAYOUT, SAFE, SAFE_WIDTH, W, H, outlinedText } from "../theme";

/**
 * Joke visuals over the reel. Every gag is a centred card in the media zone (under the captions,
 * above the platform UI), so nothing needs placing by hand: each type only decides what's inside.
 */
const ZONE_BOTTOM = LAYOUT.mediaCardBottom;
/** Gags start under the captions; the demo scene may push captions lower (src/render/layout.ts). */
const ZoneContext = React.createContext({ top: LAYOUT.mediaTop, height: ZONE_BOTTOM - LAYOUT.mediaTop });
const useZone = () => React.useContext(ZoneContext);

/** Springs in, fades out over its last few frames. */
function useEnterExit(duration: number) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: { damping: 11, stiffness: 180, mass: 0.7 } });
  const exit = interpolate(frame, [duration - 7, duration], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return { frame, fps, enter, exit };
}

const Zone: React.FC<{ duration: number; children: React.ReactNode; tilt?: number }> = ({ duration, children, tilt = 0 }) => {
  const { enter, exit } = useEnterExit(duration);
  const zone = useZone();
  return (
    <div
      style={{
        position: "absolute",
        left: SAFE.left,
        width: SAFE_WIDTH,
        top: zone.top,
        height: zone.height,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        opacity: Math.min(1, enter * 1.4) * exit,
        transform: `scale(${0.55 + 0.45 * enter}) rotate(${tilt * (1 - enter) * 4 + tilt}deg)`,
      }}
    >
      {children}
    </div>
  );
};

/** Deterministic 0..1 per index, so re-renders look the same. */
const rnd = (i: number, salt: number) => {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const EmojiGag: React.FC<{ g: Extract<GagProp, { type: "emoji" }> }> = ({ g }) => {
  const { frame, fps, enter, exit } = useEnterExit(g.duration);
  const zone = useZone();
  const src = staticFile(g.file);
  if (g.motion === "rain") {
    const n = 12;
    return (
      <AbsoluteFill style={{ opacity: 0.9 * exit, pointerEvents: "none" }}>
        {Array.from({ length: n }, (_, i) => {
          const size = 80 + rnd(i, 1) * 60;
          const speed = 18 + rnd(i, 2) * 16;
          const y = -size + ((frame * speed + rnd(i, 3) * H) % (H + size));
          const x = rnd(i, 4) * (W - size);
          return <Img key={i} src={src} style={{ position: "absolute", left: x, top: y, width: size, height: size, transform: `rotate(${(rnd(i, 5) - 0.5) * 60 + frame * (rnd(i, 6) - 0.5) * 6}deg)` }} />;
        })}
      </AbsoluteFill>
    );
  }
  if (g.motion === "burst") {
    // A handful fly out from the middle, slow down and drop, like confetti.
    const n = 10;
    const cx = W / 2;
    const cy = zone.top + zone.height / 2;
    const t = frame / fps;
    return (
      <AbsoluteFill style={{ opacity: exit, pointerEvents: "none" }}>
        {Array.from({ length: n }, (_, i) => {
          const angle = (i / n) * Math.PI * 2 + rnd(i, 7) * 0.5;
          const speed = 900 + rnd(i, 8) * 700;
          const dist = speed * (1 - Math.exp(-t * 3)) / 3;
          const size = 110 + rnd(i, 9) * 70;
          const x = cx + Math.cos(angle) * dist - size / 2;
          const y = cy + Math.sin(angle) * dist + 420 * t * t - size / 2;
          return <Img key={i} src={src} style={{ position: "absolute", left: x, top: y, width: size, height: size, transform: `rotate(${(rnd(i, 10) - 0.5) * 400 * t}deg) scale(${Math.min(1, t * 6)})` }} />;
        })}
      </AbsoluteFill>
    );
  }
  if (g.motion === "flyby") {
    const size = 360;
    const p = interpolate(frame, [0, g.duration], [0, 1], { extrapolateRight: "clamp" });
    const x = -size + p * (W + size * 2) - size / 2;
    const y = zone.top + zone.height / 2 - size / 2 + Math.sin(p * Math.PI * 2) * 90;
    return (
      <div style={{ position: "absolute", left: x, top: y, width: size, height: size, transform: `rotate(${p * 540}deg)`, filter: "drop-shadow(0 18px 30px rgba(0,0,0,0.5))" }}>
        <Img src={src} style={{ width: "100%", height: "100%" }} />
      </div>
    );
  }
  const t = frame / fps;
  let transform = "";
  switch (g.motion) {
    case "pop":
      transform = `scale(${0.3 + 0.7 * enter + Math.sin(t * 6) * 0.03})`;
      break;
    case "bounce":
      transform = `translateY(${-Math.abs(Math.sin(t * Math.PI * 2.2)) * 130}px) scale(${0.4 + 0.6 * enter})`;
      break;
    case "shake":
      transform = `translateX(${Math.sin(frame * 1.9) * 24}px) rotate(${Math.sin(frame * 2.3) * 7}deg) scale(${0.4 + 0.6 * enter})`;
      break;
    case "spin":
      transform = `rotate(${frame * 14}deg) scale(${0.3 + 0.7 * enter})`;
      break;
    case "fall": {
      const drop = spring({ frame, fps, config: { damping: 9, stiffness: 120, mass: 0.9 } });
      transform = `translateY(${(1 - drop) * -1300}px) rotate(${(1 - drop) * -40}deg)`;
      break;
    }
  }
  const size = Math.min(440, zone.height - 40);
  return (
    <div style={{ position: "absolute", left: (W - size) / 2, top: zone.top + (zone.height - size) / 2, width: size, height: size, opacity: exit, transform, filter: "drop-shadow(0 18px 30px rgba(0,0,0,0.5))" }}>
      <Img src={src} style={{ width: "100%", height: "100%" }} />
    </div>
  );
};

/** Fit w×h inside maxW×maxH. */
const fit = (w: number, h: number, maxW: number, maxH: number) => {
  const s = Math.min(maxW / w, maxH / h);
  return { width: Math.round(w * s), height: Math.round(h * s) };
};

/** Label size that fits a panel: longer labels and smaller panels get smaller text. */
const labelSize = (text: string, cellW: number, cellH: number) => {
  const byWidth = Math.sqrt((cellW * cellH * 0.38) / Math.max(8, text.length)) * 1.15;
  return Math.max(26, Math.min(64, Math.floor(byWidth)));
};

/**
 * Reaction memes: the caption above the picture (white box, black text). Label memes: the labels
 * drawn into the template's blank panels, whose positions come from MEME_LAYOUTS.
 */
const MemeGag: React.FC<{ g: Extract<GagProp, { type: "meme" }> }> = ({ g }) => {
  const zone = useZone();
  const caption = g.caption?.trim() || null;
  const img = fit(g.width, g.height, SAFE_WIDTH - 48, zone.height - (caption ? 200 : 60));
  const layout = g.layout;
  return (
    <Zone duration={g.duration} tilt={-1.5}>
      <div style={{ background: "#fff", borderRadius: 22, padding: 24, width: img.width + 48, boxShadow: "0 24px 60px rgba(0,0,0,0.55)" }}>
        {caption ? <div style={{ fontFamily: FONT, fontWeight: 800, fontSize: caption.length > 40 ? 42 : 50, lineHeight: 1.15, color: "#111", marginBottom: 18 }}>{caption}</div> : null}
        <div style={{ position: "relative", width: img.width, height: img.height }}>
          <Img src={staticFile(g.file)} style={{ width: img.width, height: img.height, objectFit: "fill", borderRadius: 10, display: "block" }} />
          {layout
            ? g.labels.slice(0, layout.rows).map((label, i) => {
                const cellW = (layout.x1 - layout.x0) * img.width;
                const cellH = img.height / layout.rows;
                return (
                  <div
                    key={i}
                    style={{
                      position: "absolute",
                      left: layout.x0 * img.width,
                      top: i * cellH,
                      width: cellW,
                      height: cellH,
                      padding: "0 18px",
                      boxSizing: "border-box",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      textAlign: "center",
                      fontFamily: FONT,
                      fontWeight: 900,
                      fontSize: labelSize(label, cellW, cellH),
                      lineHeight: 1.1,
                      color: "#111",
                    }}
                  >
                    {label}
                  </div>
                );
              })
            : null}
        </div>
      </div>
    </Zone>
  );
};

const PhotoGag: React.FC<{ g: Extract<GagProp, { type: "photo" }> }> = ({ g }) => {
  const zone = useZone();
  const img = fit(g.width, g.height, SAFE_WIDTH - 120, zone.height - (g.caption ? 200 : 100));
  return (
    <Zone duration={g.duration} tilt={2}>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
        <div style={{ background: "#fff", padding: 14, paddingBottom: 18, borderRadius: 14, boxShadow: "0 24px 60px rgba(0,0,0,0.55)" }}>
          <Img src={staticFile(g.file)} style={{ width: img.width, height: img.height, objectFit: "cover", borderRadius: 6, display: "block" }} />
          <div style={{ fontFamily: FONT, fontWeight: 700, fontSize: 20, color: "#666", marginTop: 8, maxWidth: img.width, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>Photo: {g.credit}</div>
        </div>
        {g.caption ? <div style={{ fontFamily: FONT, fontWeight: 900, fontSize: 58, color: C.offWhite, marginTop: 26, textAlign: "center", lineHeight: 1.1, ...outlinedText(12) }}>{g.caption}</div> : null}
      </div>
    </Zone>
  );
};

/** A stock line that draws itself, red if it ends lower than it started. */
const ChartGag: React.FC<{ g: Extract<GagProp, { type: "chart" }> }> = ({ g }) => {
  const { frame } = useEnterExit(g.duration);
  const zone = useZone();
  const w = SAFE_WIDTH - 80;
  const h = Math.min(380, zone.height - 220);
  const min = Math.min(...g.series);
  const max = Math.max(...g.series);
  const pts = g.series.map((v, i) => [(i / (g.series.length - 1)) * w, h - ((v - min) / (max - min || 1)) * h] as const);
  const d = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const up = g.series.at(-1)! >= g.series[0]!;
  const color = up ? "#22C55E" : "#EF4444";
  const drawn = interpolate(frame, [4, Math.min(g.duration - 10, 45)], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const i = Math.max(0, Math.min(pts.length - 1, Math.round(drawn * (pts.length - 1))));
  const [dx, dy] = pts[i]!;
  return (
    <Zone duration={g.duration}>
      <div style={{ background: C.surface, border: `2px solid ${C.surfaceHi}`, borderRadius: 32, padding: "34px 40px", width: SAFE_WIDTH, boxShadow: "0 24px 60px rgba(0,0,0,0.55)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", fontFamily: FONT, marginBottom: 24 }}>
          <span style={{ fontWeight: 900, fontSize: 64, color: C.offWhite }}>{g.ticker}</span>
          <span style={{ fontWeight: 900, fontSize: 44, color }}>{g.label}</span>
        </div>
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ overflow: "visible" }}>
          <defs>
            <linearGradient id="gagfill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity={0.35} />
              <stop offset="1" stopColor={color} stopOpacity={0} />
            </linearGradient>
            <clipPath id="gagclip">
              <rect x={0} y={-20} width={w * drawn} height={h + 40} />
            </clipPath>
          </defs>
          <g clipPath="url(#gagclip)">
            <path d={`${d} L${w},${h} L0,${h} Z`} fill="url(#gagfill)" />
            <path d={d} fill="none" stroke={color} strokeWidth={9} strokeLinejoin="round" strokeLinecap="round" />
          </g>
          <circle cx={dx} cy={dy} r={16} fill={color} stroke={C.offWhite} strokeWidth={5} />
        </svg>
      </div>
    </Zone>
  );
};

const CardGag: React.FC<{ g: Extract<GagProp, { type: "card" }> }> = ({ g }) => {
  if (g.kind === "headline") {
    return (
      <Zone duration={g.duration} tilt={-1}>
        <div style={{ background: "#F5F1E8", borderRadius: 10, width: SAFE_WIDTH, boxShadow: "0 24px 60px rgba(0,0,0,0.55)", overflow: "hidden" }}>
          <div style={{ background: C.accent, color: "#fff", fontFamily: FONT, fontWeight: 900, fontSize: 38, letterSpacing: 4, padding: "14px 32px" }}>BREAKING</div>
          <div style={{ padding: "30px 36px 36px", fontFamily: "Georgia, 'Times New Roman', serif", color: "#111" }}>
            <div style={{ fontWeight: 700, fontSize: g.title.length > 32 ? 58 : 68, lineHeight: 1.08 }}>{g.title}</div>
            {g.body ? <div style={{ fontSize: 36, lineHeight: 1.3, marginTop: 18, color: "#333" }}>{g.body}</div> : null}
          </div>
        </div>
      </Zone>
    );
  }
  return (
    <Zone duration={g.duration}>
      <div style={{ background: "rgba(245,245,247,0.96)", borderRadius: 44, width: SAFE_WIDTH, padding: "30px 34px", boxShadow: "0 24px 60px rgba(0,0,0,0.55)", fontFamily: FONT, display: "flex", gap: 26, alignItems: "flex-start" }}>
        <div style={{ flex: "0 0 auto", width: 92, height: 92, borderRadius: 22, background: C.accent, color: "#fff", fontWeight: 900, fontSize: 60, display: "flex", alignItems: "center", justifyContent: "center" }}>!</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 28, fontWeight: 700, color: "#8A8A8E", marginBottom: 6 }}>
            <span>NOTIFICATION</span>
            <span>now</span>
          </div>
          <div style={{ fontSize: 46, fontWeight: 900, color: "#111", lineHeight: 1.12 }}>{g.title}</div>
          {g.body ? <div style={{ fontSize: 36, fontWeight: 700, color: "#3A3A3C", lineHeight: 1.25, marginTop: 6 }}>{g.body}</div> : null}
        </div>
      </div>
    </Zone>
  );
};

/** Text memes ("Nobody: / Me: ..."): the part before a colon is the speaker, in the accent colour. */
const TextGag: React.FC<{ g: Extract<GagProp, { type: "text" }> }> = ({ g }) => (
  <Zone duration={g.duration}>
    <div style={{ background: "rgba(15,17,21,0.92)", border: `3px solid ${C.surfaceHi}`, borderRadius: 32, padding: "40px 44px", width: SAFE_WIDTH, fontFamily: FONT, boxShadow: "0 24px 60px rgba(0,0,0,0.55)" }}>
      {g.lines.map((line, i) => {
        const m = /^([^:]{1,18}):\s*(.*)$/.exec(line);
        return (
          <div key={i} style={{ fontWeight: 900, fontSize: 60, lineHeight: 1.2, color: C.offWhite, marginTop: i ? 14 : 0 }}>
            {m ? (
              <>
                <span style={{ color: C.accent }}>{m[1]}:</span> {m[2]}
              </>
            ) : (
              line
            )}
          </div>
        );
      })}
    </div>
  </Zone>
);

/** A rubber stamp that slams down from big to normal, with a little screen jolt. */
const StampGag: React.FC<{ g: Extract<GagProp, { type: "stamp" }> }> = ({ g }) => {
  const { frame, fps, exit } = useEnterExit(g.duration);
  const zone = useZone();
  const slam = spring({ frame, fps, config: { damping: 13, stiffness: 260, mass: 0.8 } });
  const scale = 2.6 - 1.6 * slam;
  const jolt = frame > 3 && frame < 10 ? Math.sin(frame * 3) * (10 - frame) : 0;
  return (
    <div style={{ position: "absolute", left: SAFE.left, width: SAFE_WIDTH, top: zone.top, height: zone.height, display: "flex", alignItems: "center", justifyContent: "center", opacity: Math.min(1, slam * 2) * exit }}>
      <div
        style={{
          transform: `translate(${jolt}px, ${jolt / 2}px) rotate(-12deg) scale(${scale})`,
          border: `12px solid ${C.accent}`,
          outline: `4px solid ${C.accent}`,
          outlineOffset: 8,
          borderRadius: 18,
          padding: "18px 40px",
          color: C.accent,
          fontFamily: FONT,
          fontWeight: 900,
          fontSize: g.text.length > 12 ? 84 : 108,
          letterSpacing: 4,
          textTransform: "uppercase",
          background: "#FAF7F0",
          boxShadow: "0 20px 50px rgba(0,0,0,0.5)",
          whiteSpace: "nowrap",
          maxWidth: SAFE_WIDTH,
        }}
      >
        {g.text}
      </div>
    </div>
  );
};

/** Nope vs yep: red cross on the left, green tick on the right, the tick side lands second. */
const VsGag: React.FC<{ g: Extract<GagProp, { type: "vs" }> }> = ({ g }) => {
  const { frame, fps } = useEnterExit(g.duration);
  const second = spring({ frame: frame - 10, fps, config: { damping: 12, stiffness: 200 } });
  const side = (text: string, good: boolean, appear: number) => (
    <div style={{ flex: 1, background: good ? `${C.green}29` : `${C.accent}29`, border: `4px solid ${good ? C.green : C.accent}`, borderRadius: 28, padding: "34px 22px", display: "flex", flexDirection: "column", alignItems: "center", gap: 18, opacity: appear, transform: `scale(${0.7 + 0.3 * appear})` }}>
      <div style={{ width: 120, height: 120, borderRadius: 60, background: good ? C.green : C.accent, color: "#fff", fontWeight: 900, fontSize: 84, display: "flex", alignItems: "center", justifyContent: "center" }}>{good ? "✓" : "✗"}</div>
      <div style={{ fontWeight: 900, fontSize: text.length > 18 ? 42 : 52, lineHeight: 1.12, color: C.offWhite, textAlign: "center" }}>{text}</div>
    </div>
  );
  return (
    <Zone duration={g.duration}>
      <div style={{ display: "flex", gap: 22, alignItems: "stretch", width: SAFE_WIDTH, fontFamily: FONT, position: "relative" }}>
        {side(g.nope, false, 1)}
        {side(g.yep, true, second)}
        <div style={{ position: "absolute", left: "50%", top: "50%", transform: "translate(-50%,-50%)", background: C.bg, color: C.offWhite, border: `4px solid ${C.surfaceHi}`, borderRadius: 40, padding: "10px 22px", fontWeight: 900, fontSize: 40 }}>VS</div>
      </div>
    </Zone>
  );
};

/** A progress bar that races to near its target, then crawls and gets stuck. */
const LoadingGag: React.FC<{ g: Extract<GagProp, { type: "loading" }> }> = ({ g }) => {
  const { frame } = useEnterExit(g.duration);
  const target = Math.max(0, Math.min(100, g.percent));
  const fast = interpolate(frame, [4, 22], [0, target * 0.85], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const slow = interpolate(frame, [22, Math.max(23, g.duration - 14)], [0, target * 0.15], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const pct = fast + slow;
  const stuck = frame > g.duration - 20;
  return (
    <Zone duration={g.duration}>
      <div style={{ background: C.surface, border: `2px solid ${C.surfaceHi}`, borderRadius: 32, padding: "40px 44px", width: SAFE_WIDTH, fontFamily: FONT, boxShadow: "0 24px 60px rgba(0,0,0,0.55)" }}>
        <div style={{ fontWeight: 900, fontSize: 54, color: C.offWhite, lineHeight: 1.15 }}>{g.label}…</div>
        <div style={{ marginTop: 30, height: 56, borderRadius: 28, background: C.surfaceHi, overflow: "hidden" }}>
          <div style={{ width: `${Math.max(3, pct)}%`, height: "100%", borderRadius: 28, background: `repeating-linear-gradient(45deg, ${C.accent}, ${C.accent} 22px, ${C.accent}B3 22px, ${C.accent}B3 44px)`, backgroundPosition: `${frame * 3}px 0` }} />
        </div>
        <div style={{ marginTop: 20, display: "flex", justifyContent: "space-between", fontWeight: 800, fontSize: 40, color: C.muted }}>
          <span>{Math.floor(pct)}%</span>
          <span>{stuck ? "not responding" : "please wait"}</span>
        </div>
      </div>
    </Zone>
  );
};

/** The camera move itself is applied to the whole reel (see cameraTransform); this adds the reaction word. */
const ZoomGag: React.FC<{ g: Extract<GagProp, { type: "zoom" }> }> = ({ g }) => {
  const { frame, fps, exit } = useEnterExit(g.duration);
  const zone = useZone();
  if (!g.text) return null;
  const pop = spring({ frame: frame - 5, fps, config: { damping: 10, stiffness: 220 } });
  return (
    <div style={{ position: "absolute", left: SAFE.left, width: SAFE_WIDTH, top: zone.top + zone.height * 0.62, textAlign: "center", fontFamily: FONT, fontWeight: 900, fontSize: 150, color: C.offWhite, opacity: pop * exit, transform: `scale(${0.4 + 0.6 * pop}) rotate(-4deg)`, ...outlinedText(20) }}>
      {g.text}
    </div>
  );
};

/**
 * Camera punch-in for zoom gags: a fast zoom with a shake, held, then eased back out. Applied by
 * the Reel to everything under the captions.
 */
export function cameraTransform(frame: number, gags: GagProp[], fps: number): string | undefined {
  const g = gags.find((x) => x.type === "zoom" && frame >= x.from && frame < x.from + x.duration);
  if (!g) return undefined;
  const f = frame - g.from;
  const punchIn = spring({ frame: f, fps, config: { damping: 14, stiffness: 320, mass: 0.6 } });
  const out = interpolate(f, [g.duration - 8, g.duration], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const z = 1 + 0.32 * punchIn * out;
  const shake = f < 14 ? (14 - f) * 1.4 : 0;
  return `scale(${z}) translate(${Math.sin(f * 2.7) * shake}px, ${Math.cos(f * 3.1) * shake}px)`;
}

const GAG_VIEWS: { [K in GagProp["type"]]: React.FC<{ g: Extract<GagProp, { type: K }> }> } = {
  emoji: EmojiGag,
  meme: MemeGag,
  photo: PhotoGag,
  chart: ChartGag,
  card: CardGag,
  text: TextGag,
  stamp: StampGag,
  vs: VsGag,
  loading: LoadingGag,
  zoom: ZoomGag,
};

/** Caption text is ~90px tall around its centre line; gags start a little below it. */
const CAPTION_HALF = 70;

/** `demo`: the demo scene's frames and where its captions sit, so gags there start below them. */
export const Gags: React.FC<{ gags: GagProp[]; demo: { from: number; to: number; captionCenterY: number } }> = ({ gags, demo }) => (
  <>
    {gags.map((g, i) => {
      const View = GAG_VIEWS[g.type] as React.FC<{ g: GagProp }>;
      const inDemo = g.from + g.duration > demo.from && g.from < demo.to;
      const captionY = inDemo ? Math.max(LAYOUT.captionCenterY, demo.captionCenterY) : LAYOUT.captionCenterY;
      const top = Math.max(LAYOUT.mediaTop, captionY + CAPTION_HALF + 20);
      return (
        <Sequence key={i} name={`gag-${g.type}`} from={g.from} durationInFrames={g.duration} layout="none">
          <ZoneContext.Provider value={{ top, height: ZONE_BOTTOM - top }}>
            <AbsoluteFill style={{ pointerEvents: "none" }}>
              <View g={g} />
            </AbsoluteFill>
          </ZoneContext.Provider>
        </Sequence>
      );
    })}
  </>
);
