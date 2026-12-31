import pc from "picocolors";
import org from "../../../org.config.json";
import { brand, instagramHandle } from "../../config/brand.js";
import { run } from "../../lib/exec.js";
import { env } from "../../lib/env.js";
import { PUBLISHERS } from "../../publish/index.js";
import { log } from "../../lib/log.js";
import { binaryVersion, FFMPEG_INSTALL_HINT } from "../../media/ffmpeg.js";

interface Check {
  name: string;
  ok: boolean;
  detail: string;
  hint?: string;
  optional?: boolean;
}

/** First line of `<command> <args>`, or undefined when it isn't installed. */
async function version(command: string, args: string[]): Promise<string | undefined> {
  try {
    const res = await run(command, args);
    return res.code === 0 ? res.stdout.trim().split("\n")[0] : undefined;
  } catch {
    return undefined;
  }
}

export async function doctor(): Promise<boolean> {
  const checks: Check[] = [];

  const nodeMajor = Number(process.versions.node.split(".")[0]);
  checks.push({
    name: "Node.js",
    ok: nodeMajor >= 22,
    detail: `v${process.versions.node}`,
    hint: "Install Node LTS (>=22): winget install OpenJS.NodeJS.LTS",
  });

  // pnpm is a .cmd shim on Windows, which spawn() can't run without a shell.
  const pnpmVersion = process.platform === "win32" ? await version("cmd", ["/c", "pnpm", "-v"]) : await version("pnpm", ["-v"]);
  checks.push({
    name: "pnpm",
    ok: Boolean(pnpmVersion),
    detail: pnpmVersion ? `v${pnpmVersion}` : "not found",
    hint: "npm install -g pnpm",
  });

  for (const bin of ["ffmpeg", "ffprobe"]) {
    const v = await binaryVersion(bin);
    checks.push({ name: bin, ok: Boolean(v), detail: v ?? "not found on PATH", hint: FFMPEG_INSTALL_HINT });
  }

  const uv = await version("uv", ["--version"]);
  checks.push({ name: "uv (voice-over)", ok: Boolean(uv), detail: uv ?? "not found on PATH", hint: "Install it: https://docs.astral.sh/uv/ (Windows: winget install astral-sh.uv)" });

  checks.push({
    name: "GITHUB_TOKEN",
    ok: Boolean(env.githubToken),
    optional: true,
    detail: env.githubToken ? "set (5000 req/h)" : "not set (60 req/h, fine for a few repos)",
  });

  const scriptKeys = [env.anthropicKey && "ANTHROPIC_API_KEY", env.groqKey && "GROQ_API_KEY", env.geminiKey && "GEMINI_API_KEY"].filter(Boolean);
  checks.push({
    name: "Script writing keys",
    ok: scriptKeys.length > 0,
    optional: true,
    detail: scriptKeys.length ? `${scriptKeys.join(" + ")} set` : "not set (pnpm reel script needs GROQ_API_KEY, GEMINI_API_KEY or ANTHROPIC_API_KEY)",
  });

  const unbranded = [...(brand.name === "Repo Reels" ? ["name"] : []), ...(instagramHandle ? [] : ["instagramHandle"])];
  checks.push({
    name: "Branding",
    ok: unbranded.length === 0,
    optional: true,
    detail: unbranded.length ? `org.config.json still needs: ${unbranded.join(", ")}` : `${brand.name} (@${instagramHandle})`,
  });

  const noDiscord = [...Object.entries(org.discord).filter(([, v]) => !v).map(([k]) => k), ...(env.discordToken ? [] : ["DISCORD_BOT_TOKEN in .env"])];
  checks.push({
    name: "Discord review",
    ok: noDiscord.length === 0,
    optional: true,
    detail: noDiscord.length ? `missing: ${noDiscord.join(", ")}` : "configured",
  });

  checks.push({ name: "Publishing queue", ok: Boolean(org.queue.repo), optional: true, detail: org.queue.repo || "not set up (only needed for scheduled posting)" });

  for (const p of PUBLISHERS) {
    const why = await p.missingSetup();
    checks.push({ name: `Publish: ${p.label}`, ok: !why, optional: true, detail: why ? `not set up (${why})` : "ready" });
  }

  log.heading(`${brand.name} doctor`);
  let allOk = true;
  for (const c of checks) {
    const mark = c.ok ? pc.green("✔") : c.optional ? pc.dim("–") : pc.red("✗");
    console.log(` ${mark} ${pc.bold(c.name.padEnd(20))} ${c.detail}`);
    if (!c.ok && c.hint && !c.optional) {
      console.log(pc.dim(c.hint.split("\n").map((l) => `      ${l}`).join("\n")));
    }
    if (!c.ok && !c.optional) allOk = false;
  }
  console.log(allOk ? `\n${pc.green("All required tools found.")}` : `\n${pc.red("Some required tools are missing (see hints above).")}`);
  return allOk;
}
