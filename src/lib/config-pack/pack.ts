import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { config } from "@/lib/config";
import { EXAMPLE_PACK_FILES, type ExampleSettings } from "@/lib/config-pack/settings";

// The configuration pack: one folder per customer holding the choices that differ between customers
// (thresholds, lists, labels), read at run time, so a change is a file edit, not a code change. One
// install serves one customer and reads the pack CONFIG_PACK_DIR points at.
//
// - Load it only through loadPack(), which refuses a pack with problems and lists every problem, instead
//   of failing halfway through some later operation. `pnpm config:check` runs the same checks.
// - Every output the pack shaped (a run, an approval, a report) stores the pack's hash, so what it was
//   made with is known after the pack changes.
// - CHANGES.md beside the files records why each change was made; it is left out of the hash.
//
// What each file holds and how it is checked is the app's: a PackFile per file. The example's files are
// in settings.ts.

export const PACK_SCHEMA_VERSION = 1;
const SLUG = /^[a-z][a-z0-9-]*$/;

export interface PackInfo {
  schema_version: number;
  slug: string;
  name: string;
}

/** One JSON file of a pack: where it is, and what is wrong with its contents. */
export interface PackFile<T = unknown> {
  file: string;
  problems(data: T): string[];
}

export interface ConfigPack<Files extends Record<string, unknown>> {
  dir: string;
  info: PackInfo;
  data: Files;
  /** SHA-256 over every file in the pack but CHANGES.md (path and content): the version an output records. */
  sha256: string;
  /** SHA-256 of each file with LF line endings, by its path inside the pack (forward slashes). */
  files: Record<string, string>;
}

export class ConfigPackError extends Error {
  constructor(
    readonly dir: string,
    readonly problems: string[],
  ) {
    super(`The configuration pack at ${dir} has ${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
  }
}

function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

// Not configuration: the pack's change log does not change what an output is made with.
const NOT_HASHED = new Set(["CHANGES.md"]);
const TEXT_FILE = /\.(json|md|txt|csv)$/i;

/**
 * A file's hash for the pack version. Text is hashed with LF line endings, so a checkout with CRLF (Git's
 * autocrlf on Windows) gives the same pack hash as one on macOS or Linux.
 */
function fileHash(file: string): string {
  const data = readFileSync(file);
  return sha256(TEXT_FILE.test(file) ? data.toString("utf8").replace(/\r\n/g, "\n") : data);
}

/** Every file in the pack by its path inside it, with forward slashes, sorted. */
function packFiles(dir: string, prefix = ""): string[] {
  return readdirSync(path.join(dir, prefix))
    .sort()
    .flatMap((name) => {
      const relative = prefix ? `${prefix}/${name}` : name;
      return statSync(path.join(dir, relative)).isDirectory() ? packFiles(dir, relative) : [relative];
    });
}

/** The pack's hash: over each file's path and hash, so a rename changes it too. */
export function packHash(files: Record<string, string>): string {
  return sha256(
    Object.keys(files)
      .sort()
      .map((name) => `${name}\0${files[name]}\n`)
      .join(""),
  );
}

function readJson(file: string, problems: string[], label: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    problems.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

function infoProblems(info: PackInfo, dir: string): string[] {
  const problems: string[] = [];
  if (info.schema_version !== PACK_SCHEMA_VERSION) problems.push(`pack.json: schema_version must be ${PACK_SCHEMA_VERSION}`);
  if (typeof info.slug !== "string" || !SLUG.test(info.slug)) {
    problems.push("pack.json: slug must be lower case letters, digits and hyphens");
  } else if (info.slug !== path.basename(dir)) {
    problems.push(`pack.json: slug '${info.slug}' does not match the folder name '${path.basename(dir)}'`);
  }
  if (typeof info.name !== "string" || !info.name.trim()) problems.push("pack.json: name is missing");
  return problems;
}

/** The pack at `dir` and its problems. The pack is undefined when a file could not be read. */
export function inspectPack<Files extends Record<string, unknown>>(
  dir: string,
  packFilesSpec: { [K in keyof Files]: PackFile<Files[K]> },
): { pack?: ConfigPack<Files>; problems: string[] } {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return { problems: [`no configuration pack folder at ${dir}`] };
  const problems: string[] = [];
  const info = readJson(path.join(dir, "pack.json"), problems, "pack.json") as PackInfo | undefined;
  if (info) problems.push(...infoProblems(info, dir));

  const data: Partial<Files> = {};
  let unreadable = !info;
  for (const key of Object.keys(packFilesSpec) as (keyof Files)[]) {
    const spec = packFilesSpec[key];
    const value = readJson(path.join(dir, spec.file), problems, spec.file) as Files[typeof key] | undefined;
    if (value === undefined) {
      unreadable = true;
      continue;
    }
    problems.push(...spec.problems(value).map((problem) => `${spec.file}: ${problem}`));
    data[key] = value;
  }

  if (unreadable) return { problems };
  const files = Object.fromEntries(
    packFiles(dir)
      .filter((name) => !NOT_HASHED.has(name))
      .map((name) => [name, fileHash(path.join(dir, name))]),
  );
  return { pack: { dir, info: info!, data: data as Files, sha256: packHash(files), files }, problems };
}

export type ExamplePack = ConfigPack<{ settings: ExampleSettings }>;

/**
 * The active pack, checked. Read on every call, so an edit applies to the next operation without a
 * restart. Throws ConfigPackError listing every problem.
 */
export function loadPack(dir: string = config.configPackDir): ExamplePack {
  const { pack, problems } = inspectPack(dir, EXAMPLE_PACK_FILES);
  if (!pack || problems.length) throw new ConfigPackError(dir, problems);
  return pack;
}
