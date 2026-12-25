import { dirname } from "node:path";
import type { ExportResponse, SecretsListResponse } from "@hush/shared";
import { findUses } from "../code-uses";
import { type CommonFlags, findProjectFile, isProdEnv, resolveTarget } from "../config";
import { readEnvFolder } from "../env-files";
import { EXIT } from "../errors";
import { envPath, requestJson } from "../http";
import { printable } from "../text";

type Row = [label: "Missing" | "Unused" | "Suspect", key: string, note: string];

const PUBLIC = /^(NEXT_PUBLIC|VITE|PUBLIC|NUXT_PUBLIC|EXPO_PUBLIC|REACT_APP|GATSBY)_/;
const SECRET_NAME = /SECRET|PRIVATE|PASSWORD|SERVICE_ROLE/;
const SECRET_VALUE = /^(sk|rk)[_-]|^whsec_|-----BEGIN [A-Z ]*PRIVATE KEY/;

/**
 * `hush check [-p] [-e] [--names-only]`: compares what the code reads with what an environment holds.
 * Exit 1 when a key is missing. Unused and suspect keys only warn: code can build names while it runs.
 */
export async function check(opts: CommonFlags & { namesOnly?: boolean }): Promise<number> {
  const target = await resolveTarget(opts);
  const at = (suffix: string) => envPath(target.org, target.project, target.env, suffix);
  const values: Record<string, string | null> = opts.namesOnly
    ? Object.fromEntries(
        (await requestJson<SecretsListResponse>(target.apiUrl, target.token, at("/secrets"))).secrets.map((s) => [
          s.key,
          null,
        ]),
      )
    : await requestJson<ExportResponse>(target.apiUrl, target.token, at("/export"));

  const file = findProjectFile();
  const dir = file ? dirname(file.path) : process.cwd();
  const uses = findUses(dir);
  const { examples } = readEnvFolder(dir);
  const has = (key: string) => Object.hasOwn(values, key);
  const rows: Row[] = [];

  for (const [key, places] of [...uses.needed].sort(([a], [b]) => a.localeCompare(b))) {
    if (has(key)) continue;
    const [first] = places;
    const more = places.length > 1 ? ` and ${places.length - 1} more` : "";
    rows.push(["Missing", key, `used in ${first?.file}:${first?.line}${more}`]);
  }
  const named = new Map([
    ...examples.map((key) => [key, "named in the example env file"] as const),
    ...(target.projectFile?.required ?? []).map((key) => [key, "required in .hush.json"] as const),
  ]);
  for (const [key, why] of named) {
    const required = why.startsWith("required");
    if (!has(key) && !uses.needed.has(key) && (required || !uses.optional.has(key))) rows.push(["Missing", key, why]);
  }
  const missing = rows.length;

  for (const key of Object.keys(values).sort()) {
    if (!uses.needed.has(key) && !uses.optional.has(key) && !named.has(key) && !uses.mentions(key)) {
      rows.push(["Unused", key, "no file names it"]);
    }
  }
  for (const [key, value] of Object.entries(values).sort(([a], [b]) => a.localeCompare(b))) {
    const why = suspect(key, value, isProdEnv(target.env));
    if (why) rows.push(["Suspect", key, why]);
  }

  const width = Math.max(0, ...rows.map(([, key]) => key.length));
  for (const [label, key, note] of rows) {
    process.stdout.write(`${label.padEnd(9)} ${printable(key).padEnd(width)}  ${printable(note)}\n`);
  }
  if (uses.dynamic && rows.some(([label]) => label === "Unused")) {
    process.stderr.write("hush: the code also builds names while it runs, so an unused key may be in use\n");
  }
  const where = `${target.project}/${target.env}`;
  process.stderr.write(
    missing > 0
      ? `${missing} missing from ${where}\n`
      : `${where} has all ${uses.needed.size + named.size > 0 ? "the keys the code needs" : "it needs: the code reads no keys"}\n`,
  );
  return missing > 0 ? EXIT.general : 0;
}

/** Why a key looks wrong where it is. Names no part of the value. */
export function suspect(key: string, value: string | null, prod: boolean): string | null {
  if (PUBLIC.test(key) && (SECRET_NAME.test(key) || (value !== null && SECRET_VALUE.test(value)))) {
    return "looks secret, but its name puts it in the browser";
  }
  if (value === null) return null;
  if (/^(your|my)[-_ ]|^(changeme|change-me|todo|xxx+|<[^>]+>|\.\.\.)$/i.test(value)) return "looks like a placeholder";
  if (prod && /^(sk|pk|rk)_test_/.test(value)) return "test key in prod";
  if (!prod && /^(sk|rk)_live_/.test(value)) return "live key outside prod";
  if (prod && /(^|\/\/|@)(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])([:/]|$)/.test(value)) {
    return "points to your own computer";
  }
  return null;
}
