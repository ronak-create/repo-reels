import type { RepoRef } from "../github/types.js";

export interface ResolveCtx extends RepoRef {
  branch: string;
  /** Path of the README inside the repo, e.g. "README.md" or "docs/README.md". */
  readmePath: string;
}

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITY[e.toLowerCase()] ?? m;
  });
}

/**
 * Resolve a README src/href to an absolute, directly downloadable URL, exactly like github.com does:
 * relative paths resolve against the README's *blob* URL (so `../assets/x.gif` from a root README
 * points into an `assets` branch, a trick lazygit uses), then blob/raw github.com URLs map to
 * raw.githubusercontent.com.
 */
export function resolveMediaUrl(src: string, ctx: ResolveCtx): string | null {
  const cleaned = decodeEntities(src.trim()).replace(/^<|>$/g, "");
  if (!cleaned || cleaned.startsWith("#") || cleaned.startsWith("data:") || cleaned.startsWith("mailto:")) return null;

  const repoBlob = `https://github.com/${ctx.owner}/${ctx.repo}/blob/${ctx.branch}`;
  const base = `${repoBlob}/${ctx.readmePath}`;
  // On github.com a leading "/" in a README link means the repo root, not the domain root.
  const target = cleaned.startsWith("/") && !cleaned.startsWith("//") ? `${repoBlob}${cleaned}` : cleaned;
  let url: URL;
  try {
    url = new URL(target, base);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.protocol === "http:") url.protocol = "https:";

  if (url.hostname === "github.com" || url.hostname === "www.github.com") {
    // /owner/repo/blob|raw/<ref>/<path>  ->  raw.githubusercontent.com/owner/repo/<ref>/<path>
    const m = url.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/);
    if (m) return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`;
  }
  if (url.hostname === "raw.githubusercontent.com") {
    url.search = "";
  }
  return url.toString();
}

/** Normalise a homepage/link URL (adds https:// when missing). */
export function normalizeHomepage(raw: string | null | undefined): string | null {
  const s = raw?.trim();
  if (!s) return null;
  try {
    return new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`).toString();
  } catch {
    return null;
  }
}
