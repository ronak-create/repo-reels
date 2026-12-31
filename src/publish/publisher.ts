import type { PostText } from "./text.js";

export type PlatformId = "instagram";

export interface Published {
  id: string;
  url: string;
  at: string;
  /** The first comment (repo name for "link's in the comments"); no API can pin it. */
  commentId?: string;
  /** Why the first comment couldn't be posted (retried on the next publish run). */
  commentError?: string;
}

export interface PublishContext {
  onProgress?: ((msg: string) => void) | undefined;
  /**
   * A public https URL of the video, for platforms that fetch it themselves (Instagram with
   * Instagram Login can't take a direct upload). The bot uses the #featured attachment.
   */
  publicUrl?: (() => Promise<string>) | undefined;
}

/** A platform an approved reel is published to (the way TTS sits behind `TTSProvider`). */
export interface Publisher {
  id: PlatformId;
  label: string;
  /** What's missing before it can publish (shown once at startup), or null when ready. */
  missingSetup(): Promise<string | null>;
  /** Upload and publish. Throws UserError with a readable message on failure. */
  publish(video: string, text: PostText, ctx: PublishContext): Promise<{ id: string; url: string }>;
  /** Post the first comment on a published video; returns the comment's id. Absent where the post already links the repo. */
  comment?(videoId: string, message: string): Promise<string>;
}
