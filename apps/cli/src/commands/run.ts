import { fetchExportWithCache } from "../cache";
import {
  type CommonFlags,
  configDir,
  findProjectFile,
  isProdEnv,
  resolveApiUrl,
  resolveEnv,
  resolveOrg,
  resolveProject,
  resolveTokenInfo,
} from "../config";
import { CliError, EXIT } from "../errors";
import { runChild } from "../spawn";

export { isProdEnv } from "../config";

export type RunOpts = CommonFlags & {
  preserveEnv?: true | string[];
  command?: string;
  noCache?: boolean;
  refresh?: boolean;
  noStale?: boolean;
};

/**
 * `hush run [-p] [-e] [--org] [--preserve-env[=K1,K2]] [--command "<sh>"]
 *              [--no-cache] [--refresh] [--no-stale] -- cmd args...` (PLAN D4, D6).
 */
export async function run(opts: RunOpts, argv: string[]): Promise<number> {
  if (opts.command !== undefined && argv.length > 0) {
    throw new CliError("cannot pass both --command and a command after --", EXIT.usage);
  }
  const spawnArgv = opts.command !== undefined ? ["sh", "-c", opts.command] : argv;
  if (spawnArgv.length === 0) {
    throw new CliError('usage: hush run [-p project] [-e env] [--command "<sh>"] -- <command> [args...]', EXIT.usage);
  }

  const pf = findProjectFile()?.data;
  const apiUrl = resolveApiUrl(opts.api, pf);
  const tokenInfo = resolveTokenInfo(apiUrl);
  const project = resolveProject(opts.project, pf);
  const env = resolveEnv(opts.env, pf);

  let org: string;
  try {
    org = await resolveOrg(opts.org, pf, apiUrl, tokenInfo);
  } catch (e) {
    if (e instanceof CliError && e.exitCode === EXIT.network && isProdEnv(env)) {
      throw new CliError(
        `API unreachable; refusing to run ${project}/${env} without a live check (prod never uses cached secrets)`,
        EXIT.prodUnreachable,
      );
    }
    throw e;
  }

  const secrets = await fetchExportWithCache({
    cfgDir: configDir(),
    id: { apiUrl, token: tokenInfo.token, org, project, env },
    tokenId: tokenInfo.tokenId,
    noCache: opts.noCache,
    refresh: opts.refresh,
    noStale: opts.noStale,
  });

  const required = pf?.required ?? [];
  const missing = required.filter((k) => !(k in secrets));
  if (missing.length > 0) {
    throw new CliError(`required keys missing from ${org}/${project}/${env}: ${missing.join(", ")}`, EXIT.general);
  }

  const keys = Object.keys(secrets);
  if (keys.length === 0) {
    process.stderr.write(`hush: warning: ${org}/${project}/${env} has no secrets\n`);
  }

  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  for (const key of [
    "HUSH_TOKEN",
    "HUSH_MASTER_KEYS",
    "HUSH_MASTER_KEYS_FILE",
    "HUSH_PROXY_SECRET",
    "HUSH_PROXY_SECRET_FILE",
    "BETTER_AUTH_SECRET",
    "BETTER_AUTH_SECRET_FILE",
    "CREDENTIALS_DIRECTORY",
  ])
    delete childEnv[key];

  const preserveAll = opts.preserveEnv === true;
  const preserveSet = Array.isArray(opts.preserveEnv) ? new Set(opts.preserveEnv) : null;
  const overridden: string[] = [];

  for (const key of keys) {
    const val = secrets[key];
    if (val === undefined) continue;
    const existing = childEnv[key];
    if (existing !== undefined) {
      if (preserveAll || preserveSet?.has(key)) continue;
      if (existing !== val) overridden.push(key);
    }
    childEnv[key] = val;
  }

  if (overridden.length > 0) {
    process.stderr.write(`hush: overriding ${overridden.join(", ")} from shell\n`);
  }

  return await runChild(spawnArgv, childEnv);
}
