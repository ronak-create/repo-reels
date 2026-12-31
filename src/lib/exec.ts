import { spawn } from "node:child_process";

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

/**
 * Run a binary without a shell (args are passed verbatim, so paths with spaces are safe on Windows).
 * Rejects on spawn failure (e.g. binary not on PATH); resolves with the exit code otherwise.
 */
export function run(cmd: string, args: string[], opts: { cwd?: string } = {}): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

/** Like `run`, but throws with the tail of stderr if the exit code is non-zero. */
export async function runOk(cmd: string, args: string[], opts: { cwd?: string } = {}): Promise<ExecResult> {
  const res = await run(cmd, args, opts);
  if (res.code !== 0) {
    const tail = res.stderr.trim().split("\n").slice(-8).join("\n");
    throw new Error(`${cmd} exited with code ${res.code}\n${tail}`);
  }
  return res;
}
