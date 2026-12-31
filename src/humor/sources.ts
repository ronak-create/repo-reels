import path from "node:path";
import { readJson, writeJson } from "../lib/cache.js";
import { log } from "../lib/log.js";
import { paths } from "../lib/paths.js";

/**
 * Today's joke material for the script writer: what people are laughing at, reading and searching,
 * plus real stock moves and the billionaire list. Every source is free and needs no key or account;
 * each one fails on its own (an empty list), so a dead feed never stops a reel. Cached per day.
 */
export interface HumorMaterial {
  date: string;
  /** Top posts of the week in programmer-humor and meme communities (titles only). */
  memes: string[];
  /** Hacker News front page. */
  techNews: string[];
  /** Google News top stories + business. */
  news: string[];
  /** Google Trends searches, with the headline that explains each one. */
  trends: string[];
  stocks: StockMove[];
  billionaires: Array<{ rank: number; name: string; worthBillions: number; source: string }>;
  /** Popular meme templates that work in a reel (see MEME_LAYOUTS). */
  memeTemplates: MemeTemplate[];
}

/** Where a template's blank label panels are: a column (fractions of the width) split into equal rows. */
export interface MemeLayout {
  x0: number;
  x1: number;
  rows: number;
}

export interface MemeTemplate {
  name: string;
  url: string;
  width: number;
  height: number;
  /** Set for templates whose labels go into blank panels; others take a caption above the picture. */
  layout?: MemeLayout;
}

/**
 * The Imgflip templates we use. Reaction pictures read fine with a caption above them; label
 * templates have blank panels, measured here, that the labels are drawn into. Anything else
 * (speech bubbles, signs, labels on people) needs hand placement, so it's left out.
 */
export const MEME_LAYOUTS: Record<string, MemeLayout | null> = {
  "Drake Hotline Bling": { x0: 0.5, x1: 1, rows: 2 },
  "Tuxedo Winnie The Pooh": { x0: 0.44, x1: 1, rows: 2 },
  "Expanding Brain": { x0: 0, x1: 0.49, rows: 4 },
  "Disaster Girl": null,
  "Waiting Skeleton": null,
  "Sad Pablo Escobar": null,
  "Woman Yelling At Cat": null,
  "Mocking Spongebob": null,
  "Squidward window": null,
  "Ancient Aliens": null,
  "Absolute Cinema": null,
  "This Is Fine": null,
  "Megamind peeking": null,
  "Hide the Pain Harold": null,
  "Roll Safe Think About It": null,
  "Monkey Puppet": null,
  "Evil Kermit": null,
  "Inhaling Seagull": null,
  "One Does Not Simply": null,
  "Bad Luck Brian": null,
  "Success Kid": null,
  "Leonardo Dicaprio Cheers": null,
  "Surprised Pikachu": null,
  "Laughing Leo": null,
};

export interface StockMove {
  ticker: string;
  company: string;
  price: number;
  change1wPct: number;
  change1yPct: number;
  /** Biggest fall from a high within the last year, and how far it has climbed back from that low. */
  maxDrawdown1yPct: number;
  reboundFromLowPct: number;
}

/** Long-known, checked facts the stock and billionaire styles may use (feeds only cover the present). */
export const KNOWN_MOMENTS = [
  "27 January 2025: Nvidia stock fell about 17% in one day after DeepSeek released a cheap AI model, wiping out roughly 590 billion dollars, the biggest one-day loss for any company in US stock market history. It later recovered and passed a 4 trillion dollar value in July 2025 and 5 trillion in October 2025.",
  "Jensen Huang, Nvidia's CEO, is known for always wearing a black leather jacket on stage, and for saying 'the more you buy, the more you save' about GPUs.",
  "Jeff Bezos's superyacht Koru is so big it has its own support yacht, Abeona, which carries the helicopter pad.",
  "Elon Musk bought Twitter for 44 billion dollars in 2022 and renamed it X.",
  "Mark Zuckerberg spent tens of billions of dollars on the metaverse; Meta's Reality Labs division lost more than 40 billion dollars between 2020 and 2023.",
];

const TICKERS: Record<string, string> = { NVDA: "Nvidia", TSLA: "Tesla", AAPL: "Apple", MSFT: "Microsoft", META: "Meta", GOOGL: "Google", AMZN: "Amazon", INTC: "Intel", AMD: "AMD" };

/** A plain client name: nothing about the user goes to these services. */
export const UA = "Mozilla/5.0 (compatible; repo-reels/1.0)";

async function get(url: string, timeoutMs = 15000): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "*/*" }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.text();
}

const decode = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();

function xmlTags(xml: string, tag: string): string[] {
  return [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => decode(m[1]!));
}

async function lemmy(host: string, community: string, n: number): Promise<string[]> {
  const json = JSON.parse(await get(`https://${host}/api/v3/post/list?community_name=${community}&sort=TopWeek&limit=${n}`)) as { posts?: Array<{ post: { name: string; nsfw?: boolean } }> };
  return (json.posts ?? []).filter((p) => !p.post.nsfw).map((p) => p.post.name.trim());
}

async function memes(): Promise<string[]> {
  const lists = await Promise.allSettled([lemmy("programming.dev", "programmer_humor", 15), lemmy("lemmy.world", "programmerhumor", 10), lemmy("lemmy.world", "memes", 15)]);
  return [...new Set(lists.flatMap((l) => (l.status === "fulfilled" ? l.value : [])))].filter((t) => t.length >= 4 && t.length <= 120);
}

async function techNews(): Promise<string[]> {
  const json = JSON.parse(await get("https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=20")) as { hits: Array<{ title: string }> };
  return json.hits.map((h) => h.title.trim());
}

async function news(): Promise<string[]> {
  const feeds = await Promise.allSettled([
    get("https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en"),
    get("https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=en-US&gl=US&ceid=US:en"),
    get("https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=en-US&gl=US&ceid=US:en"),
  ]);
  const titles = feeds.flatMap((f) => (f.status === "fulfilled" ? xmlTags(f.value, "title").slice(1, 13) : []));
  // "Headline - Source": the source name adds nothing for a joke.
  return [...new Set(titles.filter((t) => !/Google News/.test(t)).map((t) => t.replace(/\s+-\s+[^-]+$/, "")))];
}

async function trends(): Promise<string[]> {
  const out: string[] = [];
  for (const geo of ["US", "IN"]) {
    const xml = await get(`https://trends.google.com/trending/rss?geo=${geo}`).catch(() => "");
    for (const item of xml.split("<item>").slice(1, 11)) {
      const title = xmlTags(item, "title")[0];
      const why = xmlTags(item, "ht:news_item_title")[0];
      if (title) out.push(why ? `${title}: ${why}` : title);
    }
  }
  return out;
}

/** Weekly closes for a ticker over `range` (Yahoo Finance chart API). */
export async function stockSeries(ticker: string, range: string): Promise<Array<{ t: number; close: number }>> {
  const interval = range === "1mo" ? "1d" : range === "6mo" || range === "1y" ? "1wk" : "1mo";
  const json = JSON.parse(await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=${range}&interval=${interval}`)) as {
    chart: { result?: Array<{ timestamp: number[]; indicators: { quote: Array<{ close: Array<number | null> }> } }> };
  };
  const r = json.chart.result?.[0];
  if (!r) throw new Error(`no data for ${ticker}`);
  const closes = r.indicators.quote[0]!.close;
  return r.timestamp.map((t, i) => ({ t, close: closes[i] ?? NaN })).filter((p) => Number.isFinite(p.close));
}

async function stocks(): Promise<StockMove[]> {
  const rows = await Promise.allSettled(
    Object.entries(TICKERS).map(async ([ticker, company]): Promise<StockMove> => {
      const series = await stockSeries(ticker, "1y");
      const s = series.map((p) => p.close);
      const last = s.at(-1)!;
      // Yahoo repeats today's price as its own bar, so measure the week by date, not by bar.
      const lastT = series.at(-1)!.t;
      const weekAgo = [...series].reverse().find((p) => p.t <= lastT - 6 * 86400)?.close ?? last;
      let peak = s[0]!;
      let drawdown = 0;
      let low = s[0]!;
      for (const c of s) {
        peak = Math.max(peak, c);
        const dd = (c - peak) / peak;
        if (dd < drawdown) {
          drawdown = dd;
          low = c;
        }
      }
      const pct = (x: number) => Math.round(x * 1000) / 10;
      return { ticker, company, price: Math.round(last * 100) / 100, change1wPct: pct(last / weekAgo - 1), change1yPct: pct(last / s[0]! - 1), maxDrawdown1yPct: pct(drawdown), reboundFromLowPct: pct(last / low - 1) };
    }),
  );
  return rows.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
}

async function billionaires(): Promise<HumorMaterial["billionaires"]> {
  const json = JSON.parse(await get("https://www.forbes.com/forbesapi/person/rtb/0/position/true.json?fields=rank,personName,finalWorth,source&limit=15")) as {
    personList: { personsLists: Array<{ rank: number; personName: string; finalWorth: number; source: string }> };
  };
  return json.personList.personsLists.map((p) => ({ rank: p.rank, name: p.personName, worthBillions: Math.round(p.finalWorth / 1000), source: p.source }));
}

async function memeTemplates(): Promise<MemeTemplate[]> {
  const json = JSON.parse(await get("https://api.imgflip.com/get_memes")) as { data: { memes: Array<{ name: string; url: string; width: number; height: number }> } };
  return json.data.memes
    .filter((m) => m.name in MEME_LAYOUTS)
    .map(({ name, url, width, height }) => {
      const layout = MEME_LAYOUTS[name];
      return { name, url, width, height, ...(layout ? { layout } : {}) };
    });
}

const today = () => new Date().toISOString().slice(0, 10);

/** Today's material (fetched once a day, then read from .cache/humor/). */
export async function humorMaterial(opts: { refresh?: boolean } = {}): Promise<HumorMaterial> {
  const date = today();
  const file = path.join(paths.cache, "humor", `${date}.json`);
  if (!opts.refresh) {
    const cached = await readJson<HumorMaterial>(file);
    if (cached) return cached;
  }
  const settle = async <T>(name: string, p: Promise<T>, empty: T): Promise<T> => {
    try {
      return await p;
    } catch (err) {
      log.warn(`joke material: ${name} unavailable (${(err as Error).message})`);
      return empty;
    }
  };
  const [m, t, n, tr, s, b, mt] = await Promise.all([
    settle("memes", memes(), []),
    settle("Hacker News", techNews(), []),
    settle("Google News", news(), []),
    settle("Google Trends", trends(), []),
    settle("stock prices", stocks(), []),
    settle("billionaires", billionaires(), []),
    settle("meme templates", memeTemplates(), []),
  ]);
  const material: HumorMaterial = { date, memes: m, techNews: t, news: n, trends: tr, stocks: s, billionaires: b, memeTemplates: mt };
  await writeJson(file, material);
  return material;
}
