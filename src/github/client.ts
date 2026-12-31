import path from "node:path";
import { env } from "../lib/env.js";
import { hash, readJson, writeJson } from "../lib/cache.js";
import { paths } from "../lib/paths.js";
import { UserError } from "../lib/log.js";
import type { GhCommit, GhReadme, GhRepo, GhUser, RepoRef } from "./types.js";

const API = "https://api.github.com";
/** Re-use cached API responses this fresh without even a conditional request. */
const FRESH_MS = 6 * 60 * 60 * 1000;

interface CacheEntry<T> {
  etag: string | null;
  fetchedAt: number;
  body: T;
}

export interface FetchMeta {
  cached: boolean;
}

/** Accepts https://github.com/o/r(.git)(/anything), github.com/o/r, git@github.com:o/r.git or o/r. */
export function parseRepoRef(input: string): RepoRef {
  const s = input.trim().replace(/\.git$/, "").replace(/\/+$/, "");
  const m =
    s.match(/^(?:https?:\/\/)?(?:www\.)?github\.com[/:]([^/\s]+)\/([^/\s#?]+)/i) ??
    s.match(/^git@github\.com:([^/\s]+)\/([^/\s]+)$/i) ??
    s.match(/^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/);
  if (!m?.[1] || !m[2]) {
    throw new UserError(`Not a GitHub repo URL: "${input}"`, "Expected something like https://github.com/jesseduffield/lazygit");
  }
  return { owner: m[1], repo: m[2] };
}

export function slugFor(ref: RepoRef): string {
  return `${ref.owner}-${ref.repo}`.toLowerCase().replace(/[^a-z0-9._-]/g, "-");
}

/**
 * GET a GitHub API path with an on-disk cache. Fresh entries are returned without a request;
 * stale ones are revalidated with If-None-Match (a 304 doesn't count against the rate limit).
 */
async function ghGet<T>(apiPath: string, opts: { allow404?: boolean } = {}): Promise<{ data: T | null; meta: FetchMeta }> {
  const file = path.join(paths.apiCache, `${hash(apiPath)}.json`);
  const entry = await readJson<CacheEntry<T | null>>(file);
  if (entry && Date.now() - entry.fetchedAt < FRESH_MS) return { data: entry.body, meta: { cached: true } };

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "repo-reels",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (env.githubToken) headers.Authorization = `Bearer ${env.githubToken}`;
  if (entry?.etag) headers["If-None-Match"] = entry.etag;

  let res: Response;
  try {
    res = await fetch(`${API}${apiPath}`, { headers });
  } catch (err) {
    if (entry) return { data: entry.body, meta: { cached: true } }; // offline: fall back to stale cache
    throw new UserError(`Could not reach the GitHub API (${(err as Error).message}).`, "Check your internet connection.");
  }

  if (res.status === 304 && entry) {
    await writeJson(file, { ...entry, fetchedAt: Date.now() });
    return { data: entry.body, meta: { cached: true } };
  }
  if (res.status === 404 && opts.allow404) {
    await writeJson(file, { etag: null, fetchedAt: Date.now(), body: null } satisfies CacheEntry<null>);
    return { data: null, meta: { cached: false } };
  }
  if (res.status === 404) throw new UserError(`GitHub returned 404 for ${apiPath}.`, "Is the repo public and the URL spelled correctly?");
  if (res.status === 401) throw new UserError("GitHub rejected GITHUB_TOKEN (401).", "Fix or remove GITHUB_TOKEN in .env.");
  if (res.status === 403 || res.status === 429) {
    const reset = Number(res.headers.get("x-ratelimit-reset") ?? 0) * 1000;
    const when = reset ? ` Resets at ${new Date(reset).toLocaleTimeString()}.` : "";
    throw new UserError(`GitHub API rate limit hit.${when}`, env.githubToken ? undefined : "Add GITHUB_TOKEN to .env for 5000 req/h.");
  }
  if (!res.ok) throw new Error(`GitHub API ${res.status} for ${apiPath}: ${(await res.text()).slice(0, 200)}`);

  const body = (await res.json()) as T;
  await writeJson(file, { etag: res.headers.get("etag"), fetchedAt: Date.now(), body } satisfies CacheEntry<T>);
  return { data: body, meta: { cached: false } };
}

export async function getRepo(ref: RepoRef) {
  const r = await ghGet<GhRepo>(`/repos/${ref.owner}/${ref.repo}`);
  return { repo: r.data!, meta: r.meta };
}

/** Repository search (its own limit: 30 requests a minute with a token). */
export async function searchRepos(query: string, opts: { sort?: "stars" | "updated"; perPage?: number } = {}): Promise<GhRepo[]> {
  const r = await ghGet<{ items: GhRepo[] }>(`/search/repositories?q=${encodeURIComponent(query)}&sort=${opts.sort ?? "stars"}&order=desc&per_page=${opts.perPage ?? 50}`);
  return r.data?.items ?? [];
}

export async function getUser(login: string) {
  const r = await ghGet<GhUser>(`/users/${login}`);
  return { user: r.data!, meta: r.meta };
}

export async function getLastCommitDate(ref: RepoRef, branch: string): Promise<string | null> {
  const r = await ghGet<GhCommit[]>(`/repos/${ref.owner}/${ref.repo}/commits?per_page=1&sha=${encodeURIComponent(branch)}`, { allow404: true });
  const c = r.data?.[0]?.commit;
  return c?.committer?.date ?? c?.author?.date ?? null;
}

export async function getReadme(ref: RepoRef): Promise<{ path: string; markdown: string; meta: FetchMeta } | null> {
  const r = await ghGet<GhReadme>(`/repos/${ref.owner}/${ref.repo}/readme`, { allow404: true });
  if (!r.data) return null;
  const markdown = Buffer.from(r.data.content, (r.data.encoding as BufferEncoding) || "base64").toString("utf8");
  return { path: r.data.path, markdown, meta: r.meta };
}
