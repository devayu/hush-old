import { readFileSync } from "node:fs";
import {
  isValidSecretKey,
  isValidSecretValue,
  LIMITS,
  parseDotenv,
  type SecretBatchResponse,
  type SecretsListResponse,
} from "@quickie/shared";
import { invalidateEntry } from "../cache";
import { type CommonFlags, configDir, resolveTarget } from "../config";
import { CliError, EXIT } from "../errors";
import { envPath, requestJson } from "../http";
import { readAllStdin } from "../prompt";

/**
 * `quickie import FILE [--overwrite] [-p] [-e]` (PLAN D3, D6).
 * Parses with shared `parseDotenv`; without `--overwrite`, existing keys are skipped.
 * Invalidates cache on success. Prints created/updated/skipped counts.
 */
export async function importSecrets(
  opts: CommonFlags & { overwrite?: boolean },
  file: string | undefined,
): Promise<number> {
  if (!file) throw new CliError("usage: quickie import <FILE> [--overwrite] [-p project] [-e env]", EXIT.usage);

  let text: string;
  if (file === "-") {
    text = await readAllStdin();
  } else {
    try {
      text = readFileSync(file, "utf8");
    } catch (e) {
      throw new CliError(`cannot read ${file}: ${e instanceof Error ? e.message : String(e)}`, EXIT.general);
    }
  }

  const parsed = parseDotenv(text);
  const entries = new Map<string, string>();
  const invalidKeys: string[] = [];
  const oversizedKeys: string[] = [];

  for (const item of parsed) {
    if (!isValidSecretKey(item.key)) {
      invalidKeys.push(`${item.key} (line ${item.line})`);
      continue;
    }
    if (!isValidSecretValue(item.value)) {
      oversizedKeys.push(`${item.key} (line ${item.line})`);
      continue;
    }
    entries.set(item.key, item.value);
  }

  if (invalidKeys.length > 0) {
    throw new CliError(`invalid secret key(s): ${invalidKeys.join(", ")}`, EXIT.general);
  }
  if (oversizedKeys.length > 0) {
    throw new CliError(`value(s) exceed 64 KiB limit: ${oversizedKeys.join(", ")}`, EXIT.general);
  }

  const target = await resolveTarget(opts);

  if (entries.size === 0) {
    process.stderr.write("0 created, 0 updated, 0 skipped.\n");
    return 0;
  }

  let existingKeys = new Set<string>();
  if (!opts.overwrite) {
    const list = await requestJson<SecretsListResponse>(
      target.apiUrl,
      target.token,
      envPath(target.org, target.project, target.env, "/secrets"),
    );
    existingKeys = new Set(list.secrets.map((s) => s.key));
  }

  const toUpsert: Record<string, string> = {};
  let skipped = 0;
  for (const [k, v] of entries) {
    if (!opts.overwrite && existingKeys.has(k)) {
      skipped++;
    } else {
      toUpsert[k] = v;
    }
  }

  const upsertKeys = Object.keys(toUpsert);
  if (upsertKeys.length === 0) {
    process.stderr.write(`0 created, 0 updated, ${skipped} skipped.\n`);
    return 0;
  }

  if (upsertKeys.length > LIMITS.batchMaxKeys) {
    throw new CliError(
      `import has ${upsertKeys.length} keys, exceeding batch limit of ${LIMITS.batchMaxKeys}`,
      EXIT.general,
    );
  }

  const res = await requestJson<SecretBatchResponse>(
    target.apiUrl,
    target.token,
    envPath(target.org, target.project, target.env, "/secrets/batch"),
    { method: "POST", body: { upsert: toUpsert, delete: [] } },
  );

  invalidateEntry(configDir(), {
    apiUrl: target.apiUrl,
    token: target.token,
    org: target.org,
    project: target.project,
    env: target.env,
  });

  process.stderr.write(`${res.created.length} created, ${res.updated.length} updated, ${skipped} skipped.\n`);
  return 0;
}
