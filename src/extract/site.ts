import path from "node:path";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { exists, writeFileAtomic } from "../lib/cache.js";
import { run, runOk } from "../lib/exec.js";
import { log, UserError } from "../lib/log.js";
import { ensureDir, paths, ROOT } from "../lib/paths.js";
import { assertFfmpeg, probe } from "../media/ffmpeg.js";

// Keep Playwright's browser inside the project (no paths with spaces; easy to delete).
process.env.PLAYWRIGHT_BROWSERS_PATH ??= paths.playwright;

/**
 * CSS viewport + scale for the recording. 600 CSS px wide makes most sites use their tablet/mobile
 * layout (readable text in the reel); x1.8 gives a crisp 1080x850 frame that fits the media zone.
 */
const VIEWPORT = { width: 600, height: 472 };
const SCALE = 1.8;
const FPS = 30;
const DURATION_SEC = 14;
const HOLD_TOP_SEC = 1.5;
const HOLD_END_SEC = 1.5;
/** Scroll at most this many screens down the page. */
const MAX_SCREENS = 3.5;

export interface SiteRecording {
  file: string;
  width: number;
  height: number;
  duration: number;
  cached: boolean;
}

/** Launch headless Chromium, installing Playwright's headless shell on first use. */
async function launchBrowser() {
  const { chromium } = await import("playwright");
  try {
    return await chromium.launch();
  } catch (err) {
    if (!/Executable doesn't exist|playwright install/i.test((err as Error).message)) throw err;
  }
  log.info("Installing Playwright Chromium (one-time, ~100 MB)…");
  const res = await run(process.execPath, [path.join(ROOT, "node_modules", "playwright", "cli.js"), "install", "chromium-headless-shell"]);
  if (res.code !== 0) throw new UserError("Couldn't install Playwright's Chromium.", res.stderr.trim().split("\n").slice(-4).join("\n"));
  return chromium.launch();
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/**
 * Record a smooth scroll of `url` into `<reelDir>/assets/site.mp4`.
 * Frame-by-frame screenshots of a scripted scroll (not Playwright's VP8 screen recorder) keep it
 * sharp and perfectly smooth. Cached: re-runs reuse the recording for the same URL.
 */
export async function recordSite(url: string, reelDir: string, onProgress?: (msg: string) => void): Promise<SiteRecording> {
  await assertFfmpeg();
  const assets = await ensureDir(path.join(reelDir, "assets"));
  const out = path.join(assets, "site.mp4");
  const stamp = path.join(assets, ".site.mp4.src");
  const key = `${url}|${VIEWPORT.width}x${VIEWPORT.height}@${SCALE}|${DURATION_SEC}`;
  if ((await exists(out)) && (await readFile(stamp, "utf8").catch(() => "")) === key) {
    const info = await probe(out);
    return { file: out, width: info.width, height: info.height, duration: info.duration, cached: true };
  }

  const browser = await launchBrowser();
  const framesDir = path.join(paths.cache, "site-frames", path.basename(reelDir));
  await rm(framesDir, { recursive: true, force: true });
  await mkdir(framesDir, { recursive: true });
  try {
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: SCALE, colorScheme: "dark", locale: "en-US" });
    const page = await context.newPage();
    try {
      await page.goto(url, { waitUntil: "networkidle", timeout: 30_000 });
    } catch {
      // Some sites never go network-idle (analytics, websockets); a loaded page is good enough.
      await page.waitForLoadState("load", { timeout: 15_000 }).catch(() => undefined);
    }
    // Best-effort: dismiss cookie/consent banners so they don't cover the site.
    for (const name of [/^accept( all)?( cookies)?$/i, /^(i )?agree$/i, /^got it!?$/i, /^allow all$/i, /^ok(ay)?$/i]) {
      const btn = page.getByRole("button", { name }).first();
      if (await btn.isVisible({ timeout: 300 }).catch(() => false)) await btn.click({ timeout: 1000 }).catch(() => undefined);
    }
    await page.addStyleTag({ content: "html,body{scroll-behavior:auto!important} ::-webkit-scrollbar{display:none}" }).catch(() => undefined);

    // Scroll through once so lazy-loaded images are in place, then back to the top.
    const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    const maxScroll = Math.max(0, Math.min(pageHeight - VIEWPORT.height, VIEWPORT.height * MAX_SCREENS));
    for (let y = 0; y <= maxScroll; y += VIEWPORT.height / 2) {
      await page.evaluate((yy) => window.scrollTo(0, yy), y);
      await page.waitForTimeout(250);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(800);

    const total = DURATION_SEC * FPS;
    const scrollFrames = (DURATION_SEC - HOLD_TOP_SEC - HOLD_END_SEC) * FPS;
    for (let f = 0; f < total; f++) {
      const t = Math.min(1, Math.max(0, (f - HOLD_TOP_SEC * FPS) / scrollFrames));
      await page.evaluate((yy) => window.scrollTo(0, yy), Math.round(ease(t) * maxScroll));
      const buf = await page.screenshot({ type: "jpeg", quality: 90 });
      await writeFile(path.join(framesDir, `f${String(f).padStart(4, "0")}.jpg`), buf);
      if (f % 60 === 0) onProgress?.(`recording ${url}: ${Math.round((f / total) * 100)}%`);
    }
  } catch (err) {
    throw new UserError(`Couldn't record ${url}: ${(err as Error).message.split("\n")[0]}`);
  } finally {
    await browser.close();
  }

  await runOk("ffmpeg", [
    "-y", "-v", "error", "-framerate", String(FPS), "-i", path.join(framesDir, "f%04d.jpg"),
    "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-movflags", "+faststart",
    out,
  ]);
  await writeFileAtomic(stamp, key);
  await rm(framesDir, { recursive: true, force: true });
  const info = await probe(out);
  return { file: out, width: info.width, height: info.height, duration: info.duration, cached: false };
}
