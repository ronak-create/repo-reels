import { run } from "../lib/exec.js";
import { log, UserError } from "../lib/log.js";

/**
 * One bot at a time. Two bots both answer `/reel` and race each other ("Interaction has already
 * been acknowledged"), and on Windows stopping `pnpm discord:bot` can leave its node child running.
 * So at startup the bot looks for other node processes running src/discord/bot.ts (orphans
 * included) and refuses to start, or stops them with `--replace`.
 */

export interface ProcessInfo {
  pid: number;
  commandLine: string;
}

const BOT_SCRIPT = /src[\\/]discord[\\/]bot\.ts\b/;

/** Bot processes other than this one and its tsx launcher (whose command line names the same script). */
export function otherBots(processes: ProcessInfo[], self: { pid: number; ppid: number }): ProcessInfo[] {
  return processes.filter((p) => p.pid !== self.pid && p.pid !== self.ppid && BOT_SCRIPT.test(p.commandLine));
}

/** Running node processes with their command lines. */
async function nodeProcesses(): Promise<ProcessInfo[]> {
  const res =
    process.platform === "win32"
      ? await run("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | ForEach-Object { "$($_.ProcessId)\`t$($_.CommandLine)" }`,
        ])
      : await run("ps", ["-eo", "pid=,args="]);
  if (res.code !== 0) throw new Error(`couldn't list processes: ${res.stderr.trim()}`);
  const sep = process.platform === "win32" ? /\t/ : /\s+/;
  return res.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [pid, ...rest] = line.split(sep);
      return { pid: Number(pid), commandLine: rest.join(" ") };
    })
    .filter((p) => Number.isInteger(p.pid) && p.pid > 0);
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Refuse to start next to another bot, or stop the others first when `replace` is set. */
export async function ensureSingleBot(opts: { replace?: boolean } = {}): Promise<void> {
  const others = otherBots(await nodeProcesses(), { pid: process.pid, ppid: process.ppid });
  if (!others.length) return;
  const pids = others.map((p) => p.pid);
  if (!opts.replace) {
    throw new UserError(
      `Another copy of this bot is already running (pid ${pids.join(", ")}). Two bots would race each other for every /reel.`,
      `Restart it with: pnpm discord:bot --replace   (stops the old one first; an unfinished reel is reported in #mod-log)`,
    );
  }
  for (const pid of pids) {
    try {
      process.kill(pid);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ESRCH") throw err;
    }
  }
  const deadline = Date.now() + 10_000;
  while (pids.some(alive)) {
    if (Date.now() > deadline) throw new UserError(`Couldn't stop the old bot (pid ${pids.filter(alive).join(", ")}).`, "Stop it by hand, e.g. Stop-Process -Id <pid>.");
    await new Promise((r) => setTimeout(r, 200));
  }
  log.ok(`stopped the old bot (pid ${pids.join(", ")})`);
}
