import { brand, instagramHandle } from "../config/brand.js";
import { builderDisplayName } from "../lib/text.js";
import { cleanHashtag, HASHTAGS } from "../script/postCopy.js";
import type { Spec } from "../spec/schema.js";
import { getProvider } from "../tts/registry.js";

/**
 * The caption and first comment for publishing a reel. The written part comes from `spec.post`
 * (`reel script` / `reel captions`); without it, from the repo's description. The builder credit,
 * repo and follow line are always added here.
 */
export interface PostText {
  /** Instagram caption (links aren't clickable there, so the repo is named in full). */
  caption: string;
  /** First comment: where to find the repo ("link's in the comments"). */
  firstComment: string;
  /** Exactly what's used for the caption: written by the LLM, or the fallback template. */
  source: "written" | "template";
}

/** Supertonic's licence asks for this notice wherever its speech is published (use restriction e). */
export const AI_VOICE = "🎙️ AI-generated voice";
const aiVoiceLine = (spec: Spec): string[] => (getProvider(spec.ttsProvider, spec.voice).id === "supertonic" ? [AI_VOICE] : []);

/** Topics that say nothing about the project. */
const NOISE_TOPICS = new Set(["hacktoberfest", "awesome", "open-source", "opensource", "github"]);

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** Hashtags from the repo's topics, for the template and to top up a short list. */
function topicHashtags(spec: Spec): string[] {
  return ["#opensource", ...spec.repo.topics.filter((t) => !NOISE_TOPICS.has(t.toLowerCase())).map(cleanHashtag).filter((t): t is string => Boolean(t))];
}

/** Exactly HASHTAGS unique tags: the written ones first, topped up from the topics. */
function fiveHashtags(written: string[], spec: Spec): string[] {
  const out: string[] = [];
  for (const t of [...written.map(cleanHashtag), ...topicHashtags(spec), "#github", "#programming", "#devtools", "#coding"]) {
    if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
    if (out.length === HASHTAGS) break;
  }
  return out;
}

export function postText(spec: Spec, handle: string = instagramHandle): PostText {
  const builder = builderDisplayName(spec.owner.name ?? spec.owner.login);
  const credit = spec.owner.type === "Organization" ? `the ${builder} team` : builder;
  const written = spec.post;
  const hashtags = fiveHashtags(written?.hashtags ?? [], spec);
  const hook = spec.hook.replace(/[<>]/g, "").trim();
  const pitch = written?.pitch.trim() || (spec.repo.description?.trim() ? `${spec.repo.fullName}: ${spec.repo.description.trim()}` : spec.repo.fullName);
  const follow = handle ? [`Follow @${handle} for more.`] : [];

  const caption = [hook || spec.repo.fullName, "", pitch, "", `${brand.emoji} Built by ${credit} · github.com/${spec.repo.fullName}`, ...follow, ...aiVoiceLine(spec), "", hashtags.join(" ")].join("\n");

  return {
    caption: clip(caption, 2200),
    firstComment: `${brand.emoji} Repo: github.com/${spec.repo.fullName} (built by ${credit})`,
    source: written ? "written" : "template",
  };
}
