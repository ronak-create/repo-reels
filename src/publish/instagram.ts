import path from "node:path";
import { hash, readJson, writeJson } from "../lib/cache.js";
import { env } from "../lib/env.js";
import { log, UserError } from "../lib/log.js";
import { paths } from "../lib/paths.js";
import type { Publisher } from "./publisher.js";
import type { PostText } from "./text.js";

/**
 * Instagram Reels through the Instagram API with Instagram Login (graph.instagram.com): create a
 * REELS container from a public video URL, wait for Instagram to fetch and process it, publish.
 * Direct (resumable) uploads exist only for Facebook Login apps ("video_url is required" here), so
 * the caller supplies the URL: the bot's #featured attachment. Needs a professional
 * (business/creator) account and a long-lived token from the Meta app dashboard; the token lasts 60
 * days and is refreshed here once a week.
 */

const VERSION = "v25.0";
const GRAPH = `https://graph.instagram.com/${VERSION}`;
const authFile = path.join(paths.auth, "instagram.json");
const REFRESH_AFTER_MS = 7 * 24 * 3600 * 1000;

interface InstagramAuth {
  token: string;
  /** Hash of the .env token this came from; a new token in .env replaces the stored one. */
  source: string;
  refreshedAt: string;
  userId: string;
  username: string;
}

interface GraphErrorBody {
  error?: { message?: string; code?: number; error_subcode?: number; error_user_msg?: string };
}

export function graphError(status: number, body: GraphErrorBody, action: string): UserError {
  const e = body.error;
  const message = e?.error_user_msg ?? e?.message ?? `HTTP ${status}`;
  if (e?.code === 190) return new UserError(`Instagram refused the token while trying to ${action}: ${message}`, "Generate a new token in the Meta app dashboard, put it in INSTAGRAM_ACCESS_TOKEN, and run: pnpm reel auth instagram");
  if (e?.code === 9 || e?.error_subcode === 2207042) return new UserError("Instagram's publishing limit for the last 24 hours is used up.", "Use Retry later.");
  if (e?.code === 10 || e?.code === 200) {
    return new UserError(
      `Instagram says the app lacks permission to ${action}: ${message}`,
      "The token needs instagram_business_basic, instagram_business_content_publish and instagram_business_manage_comments: generate a new one in the Meta app dashboard (README → Instagram).",
    );
  }
  return new UserError(`Instagram couldn't ${action}: ${message}${e?.code ? ` (code ${e.code}${e.error_subcode ? `/${e.error_subcode}` : ""})` : ""}.`);
}

async function graph<T>(token: string, method: "GET" | "POST", pathAndQuery: string, action: string, body?: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${GRAPH}${pathAndQuery}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json().catch(() => ({}))) as T & GraphErrorBody;
  if (!res.ok || json.error) throw graphError(res.status, json, action);
  return json;
}

async function whoAmI(token: string): Promise<{ userId: string; username: string }> {
  const me = await graph<{ user_id?: string; id: string; username: string }>(token, "GET", "/me?fields=user_id,username", "read the account");
  return { userId: me.user_id ?? me.id, username: me.username };
}

async function refresh(auth: InstagramAuth): Promise<InstagramAuth> {
  const res = await fetch(`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(auth.token)}`);
  const json = (await res.json().catch(() => ({}))) as { access_token?: string } & GraphErrorBody;
  if (!res.ok || !json.access_token) throw graphError(res.status, json, "refresh the token");
  const next = { ...auth, token: json.access_token, refreshedAt: new Date().toISOString() };
  await writeJson(authFile, next);
  return next;
}

/** The stored sign-in, adopting a new .env token and refreshing a week-old one. */
async function session(opts: { forceRefresh?: boolean } = {}): Promise<InstagramAuth> {
  let auth = await readJson<InstagramAuth>(authFile);
  const fromEnv = env.instagramToken;
  if (fromEnv && auth?.source !== hash(fromEnv)) {
    auth = { token: fromEnv, source: hash(fromEnv), refreshedAt: new Date().toISOString(), ...(await whoAmI(fromEnv)) };
    await writeJson(authFile, auth);
  }
  if (!auth) throw new UserError("Instagram isn't set up.", "Put INSTAGRAM_ACCESS_TOKEN in .env (README → Instagram), then run: pnpm reel auth instagram");
  if (opts.forceRefresh || Date.now() - Date.parse(auth.refreshedAt) > REFRESH_AFTER_MS) {
    try {
      auth = await refresh(auth);
    } catch (err) {
      // A token under 24 hours old can't be refreshed yet; it still works.
      if (!opts.forceRefresh) log.warn(`Instagram token refresh failed (still using it): ${(err as Error).message}`);
      else throw err;
    }
  }
  return auth;
}

/** `pnpm reel auth instagram`: check the token from .env, store it, show the account and today's quota. */
export async function signInInstagram(): Promise<void> {
  const auth = await session();
  const limit = await graph<{ data?: Array<{ quota_usage?: number; config?: { quota_total?: number } }> }>(
    auth.token,
    "GET",
    `/${auth.userId}/content_publishing_limit?fields=quota_usage,config`,
    "read the publishing limit",
  ).catch(() => null);
  const q = limit?.data?.[0];
  log.ok(`Instagram: @${auth.username} is ready${q ? ` (${q.quota_usage ?? 0}/${q.config?.quota_total ?? "?"} posts used in the last 24h)` : ""}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const instagram: Publisher = {
  id: "instagram",
  label: "Instagram",
  async missingSetup() {
    if (env.instagramToken || (await readJson<InstagramAuth>(authFile))) return null;
    return "INSTAGRAM_ACCESS_TOKEN not in .env";
  },
  async publish(_video: string, text: PostText, { onProgress, publicUrl }) {
    if (!publicUrl) throw new UserError("Instagram fetches the video from a public URL, and none was given.", "Publish through Discord's Approve (it hosts the video in #featured), or run pnpm reel publish, which does the same.");
    const { token, userId } = await session();
    const videoUrl = await publicUrl();

    onProgress?.("creating the Reel");
    const container = await graph<{ id: string }>(token, "POST", `/${userId}/media`, "create the Reel", { media_type: "REELS", video_url: videoUrl, caption: text.caption });

    // Instagram downloads and processes the video before it can be published (usually under a minute).
    onProgress?.("waiting for Instagram to process it");
    const deadline = Date.now() + 6 * 60_000;
    for (;;) {
      const s = await graph<{ status_code?: string; status?: string }>(token, "GET", `/${container.id}?fields=status_code,status`, "check processing");
      if (s.status_code === "FINISHED") break;
      if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new UserError(`Instagram couldn't process the video: ${s.status ?? s.status_code}.`);
      if (Date.now() > deadline) throw new UserError("Instagram is still processing the video after 6 minutes.", "Use Retry in a while.");
      await sleep(15_000);
    }

    onProgress?.("publishing");
    const media = await graph<{ id: string }>(token, "POST", `/${userId}/media_publish`, "publish the Reel", { creation_id: container.id });
    const link = await graph<{ permalink?: string }>(token, "GET", `/${media.id}?fields=permalink`, "read the Reel's link").catch(() => ({ permalink: undefined }));
    return { id: media.id, url: link.permalink ?? `https://www.instagram.com/${(await session()).username}/` };
  },
  async comment(mediaId: string, message: string) {
    const { token } = await session();
    // Needs instagram_business_manage_comments on the token.
    const c = await graph<{ id: string }>(token, "POST", `/${mediaId}/comments`, "post the first comment", { message });
    return c.id;
  },
};

/** For the bot's startup check: keeps a 60-day token alive even when nothing gets approved for weeks. */
export async function keepInstagramFresh(): Promise<void> {
  if (env.instagramToken || (await readJson<InstagramAuth>(authFile))) await session();
}
