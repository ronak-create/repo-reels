/** URL-level filters for README images that are never demo material. Returns a reason, or null to keep. */

const BADGE_HOSTS = [
  "shields.io",
  "img.shields.io",
  "badgen.net",
  "badge.fury.io",
  "badges.gitter.im",
  "travis-ci.org",
  "travis-ci.com",
  "circleci.com",
  "codecov.io",
  "coveralls.io",
  "goreportcard.com",
  "app.codacy.com",
  "api.codacy.com",
  "sonarcloud.io",
  "snyk.io",
  "deepwiki.com",
  "deepsource.io",
  "bestpractices.coreinfrastructure.org",
  "www.bestpractices.dev",
  "api.netlify.com",
  "readthedocs.org",
  "readthedocs.io",
  "hits.seeyoufarm.com",
  "visitor-badge.laobi.icu",
  "komarev.com",
  "repology.org",
  "liberapay.com",
  "ko-fi.com",
  "www.buymeacoffee.com",
  "cdn.buymeacoffee.com",
  "opencollective.com",
  "contrib.rocks",
  "api.star-history.com",
  "star-history.com",
  "starchart.cc",
  "repobeats.axiom.co",
  "trendshift.io",
  "www.producthunt.com",
  "api.producthunt.com",
  "github-readme-stats.vercel.app",
  "github-readme-streak-stats.herokuapp.com",
  "forthebadge.com",
  "flat.badgen.net",
  "pepy.tech",
  "static.pepy.tech",
  "img.buymeacoffee.com",
];

export function urlFilterReason(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "invalid URL";
  }
  const host = u.hostname.toLowerCase();
  const p = u.pathname.toLowerCase();

  if (BADGE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return `badge/stats service (${host})`;
  if (/\/actions\/workflows\/[^/]+\/badge\.svg$/.test(p) || /\/workflows\/.+\/badge\.svg$/.test(p)) return "CI status badge";
  if (/badge/.test(p) && (p.endsWith(".svg") || !/\.(png|jpe?g|gif|webp|mp4|webm|mov)$/.test(p))) return "badge-like URL";
  if (host.includes("discord") && /widget|badge/.test(p)) return "Discord badge";
  if (/(^|[-_./])badges?([-_.]|$)/.test(p.split("/").pop() ?? "")) return "badge image (file name)";
  if (p.endsWith(".svg") || u.search.toLowerCase().includes(".svg")) return "SVG (badge/logo-like, not usable as video)";
  if (host === "github.com" && /^\/[^/]+\.png$/.test(p)) return "GitHub user avatar";
  if (host === "avatars.githubusercontent.com") return "GitHub user avatar";
  return null;
}

/** README sections / HTML blocks whose images are sponsors, ads or people, never product visuals. */
export const SPONSOR_CONTEXT = /\b(sponsor(ed|s)?|special thanks|thanks to|supported by|backers?|powered by|donat(e|ions?)|contributors?|our users|used by|trusted by|partners?)\b/i;
