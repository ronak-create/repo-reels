/**
 * Brand tokens. Everything organisation-specific comes from org.config.json at the project root:
 * change it there, not here. The video template bundles this file, so keep it free of Node imports.
 */
import org from "../../org.config.json";

export const brand = {
  name: org.name,
  tagline: org.tagline,
  /** Marks our Discord posts and captions, and stands in for a logo. */
  emoji: org.emoji,
  colors: {
    bg: "#0F1115",
    accent: org.colors.accent,
    green: org.colors.secondary,
    offWhite: "#FAF7F0",
    /** Derived surfaces for cards / code blocks. */
    surface: "#171A21",
    surfaceHi: "#1F232C",
    muted: "#9AA0AB",
  },
  font: {
    family: "Nunito",
    /** Files in assets/brand/fonts, copied there from @fontsource/nunito. */
    files: [
      { file: "nunito-latin-700-normal.woff2", weight: "700" },
      { file: "nunito-latin-800-normal.woff2", weight: "800" },
      { file: "nunito-latin-900-normal.woff2", weight: "900" },
    ],
  },
  /** Brand logo, relative to assets/brand. The emoji is drawn if it's missing. */
  logoFile: "logo.png",
  /** Background colour of an opaque logo export (hex, no #); keyed out to transparent at render time. */
  logoBackground: org.logoBackground,
} as const;

/** Instagram handle without "@"; empty leaves the "Follow @..." line off the captions. */
export const instagramHandle: string = org.instagramHandle.replace(/^@/, "").trim();

/** House voice: used unless a spec sets voice / voiceSpeed / ttsProvider. */
export const voiceDefaults = {
  provider: "supertonic",
  /** Reels take turns between these two (recipes: scripts/supertonic.py). */
  female: "F1",
  male: "M3",
  /** Used when a spec asks for Kokoro. */
  kokoroVoice: "af_heart",
  kokoroSpeed: 1.15,
} as const;

/** Video format + platform safe area. */
export const video = {
  width: 1080,
  height: 1920,
  fps: 30,
  /** Platform UI covers these regions; no text may be placed there. */
  safe: {
    bottomFraction: 0.2,
    rightFraction: 0.15,
    /** Small comfort margins on the other sides. */
    top: 110,
    left: 64,
  },
  /** Silence/visual tail after the voice-over ends. */
  tailSeconds: 1.5,
} as const;
