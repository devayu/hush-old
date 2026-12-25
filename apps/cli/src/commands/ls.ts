import type { ExportResponse, SecretsListResponse } from "@hush/shared";
import { type CommonFlags, resolveTarget } from "../config";
import { envPath, requestJson } from "../http";

/**
 * `hush ls [-p] [-e] [--reveal] [--json]`.
 * Default lists key, version and updated time (no values).
 * `--reveal` prints `KEY=value` lines from export (never uses cache).
 */
export async function ls(opts: CommonFlags & { reveal?: boolean; json?: boolean }): Promise<number> {
  const target = await resolveTarget(opts);

  if (opts.reveal) {
    const secrets = await requestJson<ExportResponse>(
      target.apiUrl,
      target.token,
      envPath(target.org, target.project, target.env, "/export"),
    );
    const sorted: Record<string, string> = {};
    for (const k of Object.keys(secrets).sort()) {
      const v = secrets[k];
      if (v !== undefined) sorted[k] = v;
    }
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(sorted, null, 2)}\n`);
    } else {
      for (const [k, v] of Object.entries(sorted)) {
        process.stdout.write(`${k}=${v}\n`);
      }
    }
    return 0;
  }

  const res = await requestJson<SecretsListResponse>(
    target.apiUrl,
    target.token,
    envPath(target.org, target.project, target.env, "/secrets"),
  );

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return 0;
  }

  if (res.secrets.length === 0) {
    process.stderr.write(`No secrets in ${target.org}/${target.project}/${target.env}.\n`);
    return 0;
  }

  const sorted = [...res.secrets].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const keyWidth = Math.max(3, ...sorted.map((s) => s.key.length));
  const verWidth = Math.max(3, ...sorted.map((s) => `v${s.version}`.length));
  for (const s of sorted) {
    process.stdout.write(
      `${s.key.padEnd(keyWidth)}  ${`v${s.version}`.padEnd(verWidth)}  ${s.updatedAt}${s.shared ? `  shared key ${s.shared.key}, ${s.shared.env}` : ""}\n`,
    );
  }
  return 0;
}
