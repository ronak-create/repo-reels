import type { CodeBlock } from "./readme.js";

export interface TerminalCommand {
  cmd: string;
  /** Output lines shown under the command (only when the README shows them, e.g. `console` blocks). */
  output: string[];
  kind: "install" | "usage";
}

export interface TerminalInfo {
  /** Picked for the animated terminal: 1 install + up to 3 usage commands. Editable in spec.json. */
  commands: TerminalCommand[];
  /** Names the tool is invoked by (repo name + names seen in install commands). */
  binaries: string[];
  /** Why this looks like a CLI tool (empty = it doesn't). */
  cliSignals: string[];
  usageCount: number;
  installCount: number;
}

const SHELL_LANGS = new Set(["", "sh", "bash", "shell", "console", "zsh", "fish", "powershell", "ps1", "pwsh", "cmd", "bat", "terminal", "shell-session", "text"]);
const PROMPT = /^\s*(?:\$|%|>|PS>|PS [^>]*>)\s+/;
const INSTALL =
  /^(?:sudo\s+)?(?:brew|port|cargo|go|npm|pnpm|yarn|bun|pip3?|pipx|uv|apt(?:-get)?|dnf|yum|pacman|yay|paru|zypper|apk|xbps-install|emerge|nix-env|nix|scoop|choco|winget|snap|flatpak|conda|mamba|gem|pkg|eget|gah|mise|asdf|flox)\b.*\b(?:install|add|get|-S|-i)\b/i;
const CURL_PIPE = /^(?:curl|wget)\b.*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b/i;
const CLI_TOPICS = /^(cli|command-line|commandline|terminal|tui|shell|console|cli-app|command-line-tool|terminal-app)$/i;
/** Commands that are never "usage of the tool" even if they appear in usage blocks. */
const NOISE = /^(?:cd|ls|cat|echo|export|source|mkdir|rm|cp|mv|git clone|chmod|make|cmake|\.\/configure|alias|set|eval)\b/i;

/** Split a code block into commands (+ output when prompts are used). */
function parseBlock(block: CodeBlock): Array<{ cmd: string; output: string[] }> {
  const lines = block.text.replace(/\r/g, "").split("\n");
  const hasPrompts = lines.some((l) => PROMPT.test(l));
  const out: Array<{ cmd: string; output: string[] }> = [];
  let cur: { cmd: string; output: string[] } | null = null;
  let continuation = false;

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (continuation && cur) {
      cur.cmd += ` ${line.trim().replace(/\\$/, "").trim()}`;
      continuation = line.endsWith("\\");
      continue;
    }
    if (hasPrompts) {
      if (PROMPT.test(line)) {
        cur = { cmd: line.replace(PROMPT, "").replace(/\\$/, "").trim(), output: [] };
        continuation = line.endsWith("\\");
        out.push(cur);
      } else if (cur && line.trim() && cur.output.length < 8) {
        cur.output.push(line);
      }
      continue;
    }
    const t = line.trim();
    if (!t || t.startsWith("#") || t.startsWith("//") || t.startsWith("REM ")) continue;
    cur = { cmd: t.replace(/\\$/, "").trim(), output: [] };
    continuation = t.endsWith("\\");
    out.push(cur);
  }
  return out.filter((c) => c.cmd.length > 0 && c.cmd.length <= 120);
}

/** The package name an install command installs: its last non-flag argument, normalised. */
function installedName(cmd: string): string | null {
  if (/\b(bucket add|tap|repo add|add-repo|channel)\b|ppa:/i.test(cmd) || CURL_PIPE.test(cmd)) return null;
  const args = cmd.split(/\s+/).filter((a) => a && !a.startsWith("-"));
  const last = args.at(-1);
  if (!last || args.length < 3) return null;
  // go install github.com/x/y@latest -> y ; npm i -g @scope/name -> name ; winget JesseDuffield.lazygit -> lazygit
  // Go module paths end in a major-version segment (…/glow/v3@latest): use the segment before it.
  const segs = last.replace(/@[\w.-]+$/, "").split("/").filter((x) => !/^v\d+$/.test(x));
  const name = segs.pop()?.split(".").pop() ?? "";
  return /^[a-z][\w-]{1,29}$/i.test(name) ? name.toLowerCase() : null;
}

/** Rank install commands: cross-platform package managers first. */
function installRank(cmd: string): number {
  const order = ["brew", "cargo", "go", "npm", "pnpm", "pipx", "pip", "uv", "winget", "scoop", "curl"];
  const first = cmd.replace(/^sudo\s+/, "").split(/\s+/)[0]?.toLowerCase() ?? "";
  const i = order.indexOf(first);
  return i === -1 ? order.length : i;
}

export function extractTerminal(codeBlocks: CodeBlock[], repoName: string, topics: string[]): TerminalInfo {
  const shellBlocks = codeBlocks.filter((b) => SHELL_LANGS.has(b.lang));
  const parsed = shellBlocks.flatMap((b) => parseBlock(b));

  const installs = parsed.filter((c) => INSTALL.test(c.cmd) || CURL_PIPE.test(c.cmd));
  const binaries = new Set<string>([repoName.toLowerCase()]);
  for (const c of installs) {
    const n = installedName(c.cmd);
    if (n && n.length <= 30) binaries.add(n);
  }

  const startsWithBinary = (cmd: string): boolean => {
    const first = cmd.replace(/^sudo\s+/, "").split(/\s+/)[0]?.toLowerCase() ?? "";
    return binaries.has(first) || binaries.has(first.replace(/\.exe$/, ""));
  };
  // Also catch `cat file | jq '.foo'` style pipelines into the tool.
  const pipesIntoBinary = (cmd: string): boolean => cmd.split("|").slice(1).some((seg) => startsWithBinary(seg.trim()));

  const usage = parsed.filter((c) => {
    if (installs.includes(c)) return false;
    if (!(startsWithBinary(c.cmd) || pipesIntoBinary(c.cmd))) return false;
    // Shell-function bodies like `lazygit "$@"` aren't examples.
    if (/\$[@*0-9]|\$\{/.test(c.cmd)) return false;
    if (NOISE.test(c.cmd) && !pipesIntoBinary(c.cmd)) return false;
    // `tool build|test|install` are dev-workflow commands, not demos.
    return !/^(build|test|install)$/.test(c.cmd.split(/\s+/)[1] ?? "");
  });

  const cliSignals: string[] = [];
  const cliTopics = topics.filter((t) => CLI_TOPICS.test(t));
  if (cliTopics.length) cliSignals.push(`topics: ${cliTopics.join(", ")}`);
  if (usage.length >= 2) cliSignals.push(`${usage.length} README commands invoke \`${[...binaries][0]}\``);

  const bestInstall = [...installs].sort((a, b) => installRank(a.cmd) - installRank(b.cmd))[0];
  // Prefer short usage examples that show output; de-duplicate.
  const seen = new Set<string>();
  const bestUsage = usage
    .filter((c) => {
      if (seen.has(c.cmd)) return false;
      seen.add(c.cmd);
      return true;
    })
    .sort((a, b) => Number(b.output.length > 0) - Number(a.output.length > 0) || a.cmd.length - b.cmd.length)
    .slice(0, 3);

  const commands: TerminalCommand[] = [];
  if (bestInstall) commands.push({ cmd: bestInstall.cmd, output: [], kind: "install" });
  for (const u of bestUsage) commands.push({ cmd: u.cmd, output: u.output, kind: "usage" });

  return { commands, binaries: [...binaries], cliSignals, usageCount: usage.length, installCount: installs.length };
}
