import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ExportResponse, LIMITS, type SharedSource } from "@hush/shared";
import { invalidateEntry } from "./cache";
import { configDir, PROJECT_FILE, type ProjectFile } from "./config";
import type { EnvFolder } from "./env-files";
import { CliError, EXIT } from "./errors";
import { isLink } from "./git";
import { envPath, requestJson } from "./http";
import { list, printable, say } from "./text";

/** Saving env files in hush, for `up` and `scan`. */

export type Target = { apiUrl: string; token: string; org: string; project: string };
/** A name in the environment, and the shared key it takes its value from. */
export type Link = { key: string; shared: SharedSource };

const LINKS_AT_ONCE = 100;

export async function read({ apiUrl, token, org, project }: Target, env: string): Promise<ExportResponse> {
  return await requestJson(apiUrl, token, envPath(org, project, env, "/export"), { patient: true });
}

/** Saves the values. Without `replace` a key that is already there stops it. */
export async function send(target: Target, env: string, values: Map<string, string>, replace = false): Promise<void> {
  const { apiUrl, token, org, project } = target;
  for (const upsert of batches(values)) {
    await requestJson(apiUrl, token, envPath(org, project, env, "/secrets/batch"), {
      method: "POST",
      body: { upsert, delete: [], createOnly: !replace },
      patient: true,
    });
  }
  invalidateEntry(configDir(), { apiUrl, token, org, project, env });
}

export async function link(target: Target, env: string, links: Link[], replace = false): Promise<void> {
  const { apiUrl, token, org, project } = target;
  for (let i = 0; i < links.length; i += LINKS_AT_ONCE) {
    await requestJson(apiUrl, token, envPath(org, project, env, "/links"), {
      method: "POST",
      body: { links: links.slice(i, i + LINKS_AT_ONCE), replace },
      patient: true,
    });
  }
  invalidateEntry(configDir(), { apiUrl, token, org, project, env });
}

/** Reads the environment again and compares it with what the files say. */
export async function compareSaved(target: Target, env: string, values: Map<string, string>): Promise<void> {
  const stored = await read(target, env);
  const wrong = [...values].filter(([key, value]) => stored[key] !== value).map(([key]) => key);
  if (wrong.length > 0) {
    throw new CliError(
      `${env}: hush has something else than your files for ${list(wrong)}. Your files are untouched`,
      EXIT.general,
    );
  }
}

/** Within the limits for one request. */
function batches(values: Map<string, string>): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  let current: Record<string, string> = {};
  let keys = 0;
  let bytes = 0;
  for (const [key, value] of values) {
    const size = Buffer.byteLength(JSON.stringify({ [key]: value }));
    if (keys > 0 && (keys >= LIMITS.batchMaxKeys || bytes + size > LIMITS.bodyMaxBytes * 0.9)) {
      out.push(current);
      current = {};
      keys = 0;
      bytes = 0;
    }
    current[key] = value;
    keys++;
    bytes += size;
  }
  if (keys > 0) out.push(current);
  return out;
}

export function saveProjectFile(path: string, data: ProjectFile): void {
  if (isLink(path)) {
    throw new CliError(`${printable(path)} is a link to another file, so hush didn't write to it`, EXIT.general);
  }
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
}

/** Says which names from the example file still need a value. */
export function writeProjectFile(dir: string, { apiUrl, org, project }: Target, folder: EnvFolder): string[] {
  const dev = folder.sets.find((s) => s.env === "dev")?.values;
  // Only names that have a value: hush run stops when a required key is missing.
  const required = folder.examples.filter((key) => dev?.has(key));
  const data: ProjectFile = { api: apiUrl, org, project, environment: "dev" };
  if (required.length > 0) data.required = required;
  saveProjectFile(join(dir, PROJECT_FILE), data);
  return folder.examples.filter((key) => !dev?.has(key));
}

export function warnCommitted(files: Iterable<string>): void {
  say(`Careful:  git has ${list(files)} in its history, so everyone with the repo has those keys.`);
  say("          Make new ones where you got them, then change them in hush.");
}
