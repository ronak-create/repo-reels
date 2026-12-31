import { readFile } from "node:fs/promises";
import { writeJson } from "../lib/cache.js";
import { UserError } from "../lib/log.js";
import { paths } from "../lib/paths.js";
import { SpecSchema, type Spec } from "./schema.js";

export async function readSpec(slug: string): Promise<Spec> {
  const file = paths.spec(slug);
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch {
    throw new UserError(`No spec found at reels/${slug}/spec.json.`, `Run: pnpm reel init <github-url>   (slugs are owner-repo, lowercase)`);
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (err) {
    throw new UserError(`reels/${slug}/spec.json is not valid JSON: ${(err as Error).message}`, "Check for a missing comma or quote near the reported position.");
  }
  const parsed = SpecSchema.safeParse(json);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  • ${i.path.join(".") || "(root)"}: ${i.message}`).join("\n");
    throw new UserError(`reels/${slug}/spec.json failed validation:\n${issues}`);
  }
  return parsed.data;
}

/** Returns the existing spec if there is one and it parses; never throws. */
export async function readSpecIfValid(slug: string): Promise<Spec | undefined> {
  try {
    return await readSpec(slug);
  } catch {
    return undefined;
  }
}

export async function writeSpec(spec: Spec): Promise<void> {
  // Validate before writing so a bug can never produce an invalid spec on disk.
  const valid = SpecSchema.parse(spec);
  await writeJson(paths.spec(spec.slug), valid);
}
