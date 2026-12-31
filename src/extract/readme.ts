import { Lexer, type Token, type Tokens } from "marked";
import { decodeEntities, resolveMediaUrl, type ResolveCtx } from "./urls.js";
import { SPONSOR_CONTEXT } from "./badges.js";

/** A media reference found in the README, before download. */
export interface MediaRef {
  /** Absolute, downloadable URL. */
  url: string;
  /** src as written in the README. */
  rawSrc: string;
  alt: string;
  /** Position in README order (0-based). */
  order: number;
  /** Nearest heading above the reference; null = README header area (before any heading). */
  section: string | null;
  /** Where a wrapping link points, if the media is inside a link. */
  linkedTo: string | null;
  /** True when the media sits in a paragraph with 2+ images (classic badge row). */
  inImageRow: boolean;
  /** Text of the surrounding HTML block or section heading looks like sponsors/ads/people. */
  sponsorContext: boolean;
  /** How it was written: markdown image, <img>, <video>, <source>, or a link to a media file. */
  via: "md-image" | "html-img" | "html-video" | "html-source" | "link";
  /** width attribute when declared in HTML. */
  declaredWidth: number | null;
}

/** Block model for the styled "What it is" README scene. Inline text keeps **bold** and `code`. */
export type ReadmeBlock =
  | { type: "heading"; depth: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "code"; lang: string; text: string }
  | { type: "quote"; text: string }
  | { type: "media"; refOrder: number };

export interface CodeBlock {
  lang: string;
  text: string;
  section: string | null;
}

export interface ParsedReadme {
  media: MediaRef[];
  blocks: ReadmeBlock[];
  codeBlocks: CodeBlock[];
  headings: Array<{ depth: number; text: string }>;
  /** First real prose paragraph: the project's own one-line pitch. */
  intro: string | null;
}

/** Sections whose content never goes into the styled README scene. */
const SKIP_SECTION =
  /\b(sponsors?|backers?|contributors?|contributing|licen[cs]e|table of contents|contents|toc|donat(e|ion)|support(ers)?|acknowledg(e)?ments?|thanks|star history|stargazers|shameless|alternatives|faq|debugging|code of conduct|security|changelog|credits|authors?|maintainers?|community|related|see also|translations?|disclaimer)\b/i;

const MAX_BLOCKS = 70;
/** Budget per top-level (h1/h2) section, sub-headings included, so 30 install sub-sections can't eat the whole README. */
const MAX_BLOCKS_PER_SECTION = 14;
/** Budget per sub-section (any heading). */
const MAX_BLOCKS_PER_SUBSECTION = 5;
const MAX_CODE_LINES = 12;

const MEDIA_EXT = /\.(gif|mp4|webm|mov|m4v)(\?|#|$)/i;
const USER_ATTACHMENT = /^https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{36}$/i;

export function parseReadme(markdown: string, ctx: ResolveCtx): ParsedReadme {
  const tokens = new Lexer({ gfm: true }).lex(markdown);
  const media: MediaRef[] = [];
  const blocks: ReadmeBlock[] = [];
  const codeBlocks: CodeBlock[] = [];
  const headings: Array<{ depth: number; text: string }> = [];
  let intro: string | null = null;

  let section: string | null = null;
  let sectionSponsor = false;
  /** Depth of the heading that started a skipped section; content is skipped until a heading at <= this depth. */
  let skipDepth: number | null = null;
  let sectionBlockCount = 0;
  let subBlockCount = 0;
  const seen = new Set<string>();

  const addMedia = (rawSrc: string, partial: Omit<MediaRef, "url" | "rawSrc" | "order" | "section">): number | null => {
    const url = resolveMediaUrl(rawSrc, ctx);
    if (!url) return null;
    if (seen.has(url)) return media.find((m) => m.url === url)?.order ?? null;
    seen.add(url);
    const order = media.length;
    media.push({ url, rawSrc, order, section, ...partial, sponsorContext: partial.sponsorContext || sectionSponsor });
    return order;
  };

  const pushBlock = (b: ReadmeBlock): void => {
    if (skipDepth !== null) return;
    if (blocks.length >= MAX_BLOCKS) return;
    if (sectionBlockCount >= MAX_BLOCKS_PER_SECTION) return;
    if (b.type !== "heading") {
      if (subBlockCount >= MAX_BLOCKS_PER_SUBSECTION) return;
      subBlockCount++;
    }
    sectionBlockCount++;
    blocks.push(b);
  };

  /** Collect media from a raw HTML fragment. */
  const scanHtml = (rawHtml: string, opts: { inImageRow?: boolean; linkedTo?: string | null } = {}): number[] => {
    const html = collapsePictures(rawHtml);
    const found: number[] = [];
    const sponsor = SPONSOR_CONTEXT.test(stripTags(html));
    const tagRe = /<(img|video|source|a)\b([^>]*)>|<\/a\s*>/gi;
    const linkStack: string[] = [];
    const imgCount = (html.match(/<img\b/gi) ?? []).length;
    for (let m = tagRe.exec(html); m; m = tagRe.exec(html)) {
      if (m[0].startsWith("</")) {
        linkStack.pop();
        continue;
      }
      const tag = m[1]!.toLowerCase();
      const attrs = parseAttrs(m[2] ?? "");
      if (tag === "a") {
        linkStack.push(attrs.href ?? "");
        continue;
      }
      const linkedHref = linkStack.at(-1) ?? null;
      const linkedTo = linkedHref ? resolveMediaUrl(linkedHref, ctx) : (opts.linkedTo ?? null);
      const common = {
        alt: decodeEntities(attrs.alt ?? attrs.title ?? ""),
        linkedTo,
        inImageRow: opts.inImageRow ?? imgCount >= 3,
        sponsorContext: sponsor,
        declaredWidth: attrs.width ? parseInt(attrs.width, 10) || null : null,
      };
      if (tag === "img" && attrs.src) {
        const o = addMedia(attrs.src, { ...common, via: "html-img" });
        if (o !== null) found.push(o);
      } else if (tag === "video" && attrs.src) {
        const o = addMedia(attrs.src, { ...common, via: "html-video" });
        if (o !== null) found.push(o);
      } else if (tag === "source") {
        // <picture><source srcset> (dark/light variants) or <video><source src>.
        const src = attrs.src ?? attrs.srcset?.split(",")[0]?.trim().split(/\s+/)[0];
        if (src) {
          const o = addMedia(src, { ...common, via: attrs.src ? "html-video" : "html-source" });
          if (o !== null) found.push(o);
        }
      }
    }
    return found;
  };

  /** Flatten inline tokens to markdown-lite text, collecting media on the way. */
  const inline = (toks: Token[] | undefined, ctxFlags: { linkedTo: string | null; inImageRow: boolean }, mediaOut: number[]): string => {
    if (!toks) return "";
    let out = "";
    // Inline HTML arrives as separate tokens (`<a href>`, `<img>`, `</a>`), so track an open <a> across them.
    let htmlLink: string | null = null;
    let pictureBuf: string | null = null;
    for (const t of toks) {
      switch (t.type) {
        case "text":
        case "escape": {
          const tt = t as Tokens.Text;
          out += tt.tokens ? inline(tt.tokens, ctxFlags, mediaOut) : decodeEntities(tt.text);
          // GFM autolinks to user-attachment videos render as players on github.com.
          break;
        }
        case "strong":
          out += `**${inline((t as Tokens.Strong).tokens, ctxFlags, mediaOut)}**`;
          break;
        case "em":
        case "del":
          out += inline((t as Tokens.Em).tokens, ctxFlags, mediaOut);
          break;
        case "codespan":
          out += `\`${decodeEntities((t as Tokens.Codespan).text)}\``;
          break;
        case "br":
          out += " ";
          break;
        case "image": {
          const img = t as Tokens.Image;
          const o = addMedia(img.href, {
            alt: img.text ?? "",
            linkedTo: ctxFlags.linkedTo,
            inImageRow: ctxFlags.inImageRow,
            sponsorContext: false,
            via: "md-image",
            declaredWidth: null,
          });
          if (o !== null) mediaOut.push(o);
          break;
        }
        case "link": {
          const link = t as Tokens.Link;
          const resolved = resolveMediaUrl(link.href, ctx);
          if (resolved && (MEDIA_EXT.test(resolved) || USER_ATTACHMENT.test(resolved)) && !link.tokens?.some((x) => x.type === "image")) {
            const o = addMedia(link.href, {
              alt: link.text ?? "",
              linkedTo: null,
              inImageRow: false,
              sponsorContext: false,
              via: "link",
              declaredWidth: null,
            });
            if (o !== null) mediaOut.push(o);
            break;
          }
          out += inline(link.tokens, { ...ctxFlags, linkedTo: resolved }, mediaOut);
          break;
        }
        case "html": {
          const html = (t as Tokens.HTML).text.trim();
          // <picture>…</picture> arrives as several inline tokens; buffer it so it collapses to one image.
          if (pictureBuf !== null || /^<picture\b/i.test(html)) {
            pictureBuf = (pictureBuf ?? "") + html;
            if (/<\/picture\s*>/i.test(pictureBuf)) {
              mediaOut.push(...scanHtml(pictureBuf, { inImageRow: ctxFlags.inImageRow, linkedTo: htmlLink ?? ctxFlags.linkedTo }));
              pictureBuf = null;
            }
            break;
          }
          const open = html.match(/^<a\b[^>]*\bhref\s*=\s*["']?([^"'\s>]+)[^>]*>$/i);
          if (open?.[1]) htmlLink = resolveMediaUrl(open[1], ctx);
          else if (/^<\/a\s*>$/i.test(html)) htmlLink = null;
          else mediaOut.push(...scanHtml(html, { inImageRow: ctxFlags.inImageRow, linkedTo: htmlLink ?? ctxFlags.linkedTo }));
          break;
        }
        default:
          if ("tokens" in t && Array.isArray(t.tokens)) out += inline(t.tokens as Token[], ctxFlags, mediaOut);
          else if ("text" in t && typeof t.text === "string") out += decodeEntities(t.text);
      }
    }
    return out;
  };

  const countImages = (toks: Token[] | undefined): number => {
    let n = 0;
    for (const t of toks ?? []) {
      if (t.type === "image") n++;
      else if (t.type === "html") n += ((t as Tokens.HTML).text.match(/<img\b/gi) ?? []).length;
      if ("tokens" in t && Array.isArray(t.tokens)) n += countImages(t.tokens as Token[]);
    }
    return n;
  };

  const walk = (toks: Token[]): void => {
    for (const t of toks) {
      switch (t.type) {
        case "heading": {
          const h = t as Tokens.Heading;
          const text = cleanText(inline(h.tokens, { linkedTo: null, inImageRow: false }, []));
          if (skipDepth !== null && h.depth <= skipDepth) skipDepth = null;
          section = text || section;
          sectionSponsor = SPONSOR_CONTEXT.test(text);
          if (h.depth <= 2) sectionBlockCount = 0;
          subBlockCount = 0;
          headings.push({ depth: h.depth, text });
          if (skipDepth === null && SKIP_SECTION.test(text)) skipDepth = h.depth;
          if (text) pushBlock({ type: "heading", depth: h.depth, text });
          break;
        }
        case "paragraph": {
          const p = t as Tokens.Paragraph;
          const mediaOut: number[] = [];
          const images = countImages(p.tokens);
          const text = cleanText(inline(p.tokens, { linkedTo: null, inImageRow: images >= 2 }, mediaOut));
          // GitHub renders a bare user-attachments URL on its own line as a video player.
          const bare = p.text.trim();
          if (USER_ATTACHMENT.test(bare) && !mediaOut.length) {
            const o = addMedia(bare, { alt: "", linkedTo: null, inImageRow: false, sponsorContext: false, via: "link", declaredWidth: null });
            if (o !== null) mediaOut.push(o);
          }
          const isOnlyMedia = USER_ATTACHMENT.test(bare) || text.replace(/[\s|·•-]/g, "").length === 0;
          if (!isOnlyMedia && text.length > 0 && !isNavLine(text)) {
            pushBlock({ type: "paragraph", text });
            if (!intro && skipDepth === null && text.length >= 30 && !SPONSOR_CONTEXT.test(text)) intro = text;
          }
          if (images < 2) for (const o of mediaOut) pushBlock({ type: "media", refOrder: o });
          break;
        }
        case "html": {
          const html = (t as Tokens.HTML).text;
          const found = scanHtml(html);
          // Centered HTML taglines (<p align="center">…</p>) are common; keep their text.
          const text = cleanText(stripTags(html));
          if (text.length >= 15 && !SPONSOR_CONTEXT.test(text) && !isNavLine(text)) {
            pushBlock({ type: "paragraph", text });
            if (!intro && skipDepth === null && text.length >= 30) intro = text;
          }
          if (found.length === 1) pushBlock({ type: "media", refOrder: found[0]! });
          break;
        }
        case "code": {
          const c = t as Tokens.Code;
          const lang = (c.lang ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
          codeBlocks.push({ lang, text: c.text, section });
          const lines = c.text.split("\n");
          const text = lines.slice(0, MAX_CODE_LINES).join("\n") + (lines.length > MAX_CODE_LINES ? "\n…" : "");
          pushBlock({ type: "code", lang, text });
          break;
        }
        case "list": {
          const l = t as Tokens.List;
          // A table of contents ("- [About](#about)", nested sub-lists included) is navigation, not content.
          if (isTocList(l)) break;
          const items: string[] = [];
          for (const item of l.items) {
            const mediaOut: number[] = [];
            // List items wrap their content in text/paragraph tokens; nested lists are flattened.
            const text = cleanText(
              item.tokens
                .filter((x) => x.type !== "list")
                .map((x) => inline("tokens" in x && Array.isArray(x.tokens) ? (x.tokens as Token[]) : [x], { linkedTo: null, inImageRow: false }, mediaOut))
                .join(" "),
            );
            if (text) items.push(text);
            for (const nested of item.tokens.filter((x) => x.type === "list")) walk([nested]);
          }
          if (items.length) pushBlock({ type: "list", ordered: l.ordered, items: items.slice(0, 8) });
          break;
        }
        case "blockquote": {
          const q = t as Tokens.Blockquote;
          const mediaOut: number[] = [];
          const text = cleanText(q.tokens.map((x) => inline("tokens" in x && Array.isArray(x.tokens) ? (x.tokens as Token[]) : [x], { linkedTo: null, inImageRow: false }, mediaOut)).join(" "));
          // GitHub alert syntax ([!NOTE] etc.) is noise in a promo.
          const cleaned = text.replace(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i, "");
          if (cleaned) pushBlock({ type: "quote", text: cleaned });
          for (const o of mediaOut) pushBlock({ type: "media", refOrder: o });
          break;
        }
        case "table": {
          // Tables often hold screenshot grids; collect their media, skip the table itself.
          const tb = t as Tokens.Table;
          const cells = [...tb.header, ...tb.rows.flat()];
          const mediaOut: number[] = [];
          for (const cell of cells) inline(cell.tokens, { linkedTo: null, inImageRow: false }, mediaOut);
          break;
        }
        default:
          break;
      }
    }
  };

  walk(tokens);
  return { media, blocks, codeBlocks, headings, intro };
}

/** Every item is just one in-page link ("[About](#about)"), possibly with a nested list of the same. */
export function isTocList(l: Tokens.List): boolean {
  const onlyAnchor = (item: Tokens.ListItem): boolean => {
    const inlineTokens = item.tokens
      .filter((x) => x.type !== "list")
      .flatMap((x) => ("tokens" in x && Array.isArray(x.tokens) ? (x.tokens as Token[]) : [x]))
      .filter((x) => !(x.type === "text" && !x.raw.trim()) && x.type !== "space");
    return inlineTokens.length === 1 && inlineTokens[0]!.type === "link" && (inlineTokens[0] as Tokens.Link).href.startsWith("#");
  };
  return (
    l.items.length >= 2 &&
    l.items.every((item) => onlyAnchor(item) && item.tokens.filter((x) => x.type === "list").every((nested) => isTocList(nested as Tokens.List) || (nested as Tokens.List).items.length < 2))
  );
}

/**
 * "Homepage • Discord • GitHub" / "Docs | Blog | Demo": a row of links, not prose. Two short parts
 * count too ("English (Default) • 中文", a language switcher).
 */
export function isNavLine(text: string): boolean {
  const parts = text.split(/\s*[•|·]\s*/).filter(Boolean);
  if (parts.length >= 3) return parts.every((p) => p.split(/\s+/).length <= 4);
  return parts.length === 2 && text.length <= 40 && parts.every((p) => p.split(/\s+/).length <= 3 && !/[.!?]$/.test(p));
}

/**
 * Reduce each <picture> to one <img>: the dark-mode source if there is one (our reels are dark),
 * otherwise the <img> fallback. Avoids keeping both light and dark copies of the same banner.
 */
function collapsePictures(html: string): string {
  return html.replace(/<picture\b[^>]*>([\s\S]*?)<\/picture\s*>/gi, (_m, inner: string) => {
    const sources = [...inner.matchAll(/<source\b([^>]*)>/gi)].map((x) => parseAttrs(x[1] ?? ""));
    const img = inner.match(/<img\b([^>]*)>/i);
    const imgAttrs = img ? parseAttrs(img[1] ?? "") : {};
    const dark = sources.find((s) => /dark/i.test(s.media ?? ""));
    const src = dark?.srcset?.split(",")[0]?.trim().split(/\s+/)[0] ?? imgAttrs.src ?? sources[0]?.srcset?.split(",")[0]?.trim().split(/\s+/)[0];
    if (!src) return "";
    const alt = (imgAttrs.alt ?? "").replace(/"/g, "&quot;");
    return `<img src="${src}" alt="${alt}"${imgAttrs.width ? ` width="${imgAttrs.width}"` : ""}>`;
  });
}

function parseAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  for (let m = re.exec(s); m; m = re.exec(s)) out[m[1]!.toLowerCase()] = m[3] ?? m[4] ?? m[5] ?? "";
  return out;
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<[^>]+>/g, " "));
}

function cleanText(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}
