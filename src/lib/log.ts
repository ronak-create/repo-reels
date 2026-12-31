import pc from "picocolors";

let stepNo = 0;

export const log = {
  /** Start a numbered pipeline step. */
  step(title: string): void {
    stepNo += 1;
    console.log(`\n${pc.bold(pc.red(`[${stepNo}]`))} ${pc.bold(title)}`);
  },
  info(msg: string): void {
    console.log(`    ${msg}`);
  },
  ok(msg: string): void {
    console.log(`    ${pc.green("✔")} ${msg}`);
  },
  cached(msg: string): void {
    console.log(`    ${pc.dim("↺ cached")} ${pc.dim(msg)}`);
  },
  warn(msg: string): void {
    console.log(`    ${pc.yellow("!")} ${pc.yellow(msg)}`);
  },
  skip(msg: string): void {
    console.log(`    ${pc.dim("✗")} ${pc.dim(msg)}`);
  },
  error(msg: string): void {
    console.error(`${pc.red(pc.bold("error"))} ${msg}`);
  },
  heading(msg: string): void {
    console.log(`\n${pc.bold(pc.bgRed(pc.white(` ${msg} `)))}`);
  },
  resetSteps(): void {
    stepNo = 0;
  },
};

/** An error with a user-facing message; the CLI prints it without a stack trace. */
export class UserError extends Error {
  constructor(message: string, public readonly hint?: string) {
    super(message);
    this.name = "UserError";
  }
}
