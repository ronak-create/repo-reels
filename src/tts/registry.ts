import { UserError } from "../lib/log.js";
import { elevenLabsProvider } from "./elevenlabs.js";
import { kokoroProvider } from "./kokoro.js";
import type { TTSProvider } from "./provider.js";
import { supertonicProvider } from "./supertonic.js";
import { voiceDefaults } from "../config/brand.js";

/** All TTS providers by id. Register new providers here. */
const providers: Record<string, TTSProvider> = {
  [kokoroProvider.id]: kokoroProvider,
  [elevenLabsProvider.id]: elevenLabsProvider,
  [supertonicProvider.id]: supertonicProvider,
};

export const DEFAULT_PROVIDER: string = voiceDefaults.provider;

/** A Kokoro voice id ("af_heart") without a provider means Kokoro: reels made before Supertonic became the default. */
export function getProvider(id: string | undefined, voice?: string): TTSProvider {
  const p = providers[id ?? (voice && /^[a-z]{2}_/.test(voice) ? kokoroProvider.id : DEFAULT_PROVIDER)];
  if (!p) throw new UserError(`Unknown TTS provider "${id}".`, `Available: ${Object.keys(providers).join(", ")}`);
  return p;
}
