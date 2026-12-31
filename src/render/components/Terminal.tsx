import React from "react";
import { interpolate, useCurrentFrame } from "remotion";
import type { TerminalCommandProp } from "../types";
import { C, LAYOUT, MONO, SAFE, SAFE_WIDTH } from "../theme";

/** Typing speed in chars per frame (~27 chars/s: lively but readable). */
export const TYPE_SPEED = 0.9;
const CHARS_PER_FRAME = TYPE_SPEED;
const ENTER_PAUSE = 8;
const OUTPUT_LINE_FRAMES = 3;
const BODY_FONT = 30;

/** Colour the binary, flags and quoted strings so the command reads at a glance. */
function highlight(cmd: string): React.ReactNode[] {
  return cmd.split(/(\s+|"[^"]*"?|'[^']*'?)/g).filter(Boolean).map((part, i) => {
    let color: string = C.offWhite;
    if (i === 0) color = "#4ADE80";
    else if (/^["']/.test(part)) color = "#FDE68A";
    else if (/^--?[\w-]/.test(part)) color = "#F9A8D4";
    else if (/^[|>&;]+$/.test(part)) color = C.muted;
    return <span key={i} style={{ color }}>{part}</span>;
  });
}

/**
 * Animated terminal: types `command`, "presses enter", then reveals the README's own output lines.
 * Output is never invented; commands without output just end on a fresh prompt.
 */
export const Terminal: React.FC<{ command: TerminalCommandProp; title: string; startFrame?: number; instant?: boolean }> = ({ command, title, startFrame = 0, instant = false }) => {
  const frame = useCurrentFrame() - startFrame;
  const typed = Math.max(0, Math.min(command.cmd.length, Math.floor(frame * CHARS_PER_FRAME)));
  const typingDone = typed >= command.cmd.length;
  const doneAt = Math.ceil(command.cmd.length / CHARS_PER_FRAME);
  const afterEnter = frame - doneAt - ENTER_PAUSE;
  const outputShown = afterEnter < 0 ? 0 : Math.min(command.output.length, Math.floor(afterEnter / OUTPUT_LINE_FRAMES) + 1);
  const finished = afterEnter >= 0 && outputShown >= command.output.length;
  const cursorOn = Math.floor(frame / 15) % 2 === 0;
  const enter = instant ? 1 : interpolate(useCurrentFrame(), [0, 10], [0, 1], { extrapolateRight: "clamp" });
  // Size the window to its content (a bare command shouldn't sit in a huge empty box); bigger type when there's no output.
  const fontSize = command.output.length ? BODY_FONT : BODY_FONT * 1.25;
  const charsPerLine = Math.floor((SAFE_WIDTH - 68) / (fontSize * 0.6));
  const cmdLines = Math.ceil((command.cmd.length + 2) / charsPerLine);
  const lines = cmdLines + command.output.length + 1;
  const height = Math.min(LAYOUT.mediaCardBottom - LAYOUT.mediaTop, Math.max(300, 60 + 60 + lines * fontSize * 1.5));

  const cursor = <span style={{ display: "inline-block", width: fontSize * 0.6, height: fontSize * 1.1, background: cursorOn ? C.offWhite : "transparent", verticalAlign: "text-bottom", marginLeft: 2 }} />;
  const prompt = <span style={{ color: "#4ADE80", marginRight: 16 }}>$</span>;

  return (
    <div
      style={{
        position: "absolute",
        left: SAFE.left,
        top: LAYOUT.mediaTop,
        width: SAFE_WIDTH,
        height,
        borderRadius: 26,
        overflow: "hidden",
        background: "#0B0D11",
        boxShadow: "0 30px 90px rgba(0,0,0,0.6), 0 0 0 2px rgba(250,247,240,0.08)",
        transform: `translateY(${(1 - enter) * 40}px) scale(${0.96 + 0.04 * enter})`,
        opacity: enter,
        fontFamily: MONO,
      }}
    >
      <div style={{ height: 60, display: "flex", alignItems: "center", padding: "0 24px", background: "#151820", borderBottom: "2px solid #1F232C", position: "relative" }}>
        {["#FF5F57", "#FEBC2E", "#28C840"].map((c) => (
          <div key={c} style={{ width: 20, height: 20, borderRadius: 10, background: c, marginRight: 12 }} />
        ))}
        <div style={{ position: "absolute", left: 0, right: 0, textAlign: "center", color: C.muted, fontSize: 24, fontWeight: 500 }}>{title}</div>
      </div>
      <div style={{ padding: "30px 34px", fontSize, lineHeight: 1.5, color: C.offWhite, whiteSpace: "pre-wrap", wordBreak: "break-all" }}>
        <div>
          {prompt}
          {highlight(command.cmd.slice(0, typed))}
          {!typingDone || afterEnter < 0 ? cursor : null}
        </div>
        {command.output.slice(0, outputShown).map((line, i) => (
          <div key={i} style={{ color: "#C9C5BC" }}>{line || " "}</div>
        ))}
        {finished ? (
          <div>
            {prompt}
            {cursor}
          </div>
        ) : null}
      </div>
    </div>
  );
};
