import type { ExportResponse } from "@quickie/shared";
import { findProjectFile, readCredentials, resolveApiUrl, resolveToken } from "../config";
import { CliError, EXIT } from "../errors";
import { ensureOk, getMe, HttpFailure, request, toCliError } from "../http";
import { runChild } from "../spawn";

export function isProdEnv(slug: string): boolean {
  return slug === "prod" || slug === "production" || slug.startsWith("prod-");
}

/**
 * `quickie run [-p] [-e] [--org] -- cmd args...` (D4, without the D6 cache in M0).
 * Fetches `GET E/export`, applies it over `process.env` minus `QUICKIE_TOKEN`,
 * and spawns the command without a shell.
 */
export async function run(
  opts: { api?: string; org?: string; project?: string; env?: string },
  argv: string[],
): Promise<number> {
  if (argv.length === 0)
    throw new CliError("usage: quickie run [-p project] [-e env] -- <command> [args...]", EXIT.usage);

  const pf = findProjectFile()?.data;
  const api = resolveApiUrl(opts.api, pf);
  const token = resolveToken(api);
  const project = opts.project ?? process.env.QUICKIE_PROJECT ?? pf?.project;
  if (!project) throw new CliError("no project: pass -p, set QUICKIE_PROJECT, or run quickie init", EXIT.usage);
  const env = opts.env ?? process.env.QUICKIE_ENV ?? pf?.environment;
  if (!env) throw new CliError("no environment: pass -e, set QUICKIE_ENV, or run quickie init", EXIT.usage);

  let org = opts.org ?? process.env.QUICKIE_ORG ?? pf?.org;
  if (!org && !process.env.QUICKIE_TOKEN) org = readCredentials().hosts[api]?.orgSlug;
  if (!org) org = (await getMe(api, token)).orgs[0]?.slug;
  if (!org) throw new CliError("no org for this token", EXIT.auth);

  const path = `/v1/orgs/${encodeURIComponent(org)}/projects/${encodeURIComponent(project)}/envs/${encodeURIComponent(env)}/export`;
  let secrets: ExportResponse;
  try {
    const res = await ensureOk(await request(api, token, path));
    secrets = (await res.json()) as ExportResponse;
  } catch (e) {
    if (e instanceof HttpFailure && (e.code === "api_unreachable" || e.status >= 500) && isProdEnv(env)) {
      throw new CliError(
        `API unreachable (${e.message}); refusing to run ${org}/${project}/${env} without a live check (prod never uses cached secrets)`,
        EXIT.prodUnreachable,
      );
    }
    throw toCliError(e);
  }

  const required = pf?.required ?? [];
  const missing = required.filter((k) => !(k in secrets));
  if (missing.length > 0) {
    throw new CliError(`required keys missing from ${org}/${project}/${env}: ${missing.join(", ")}`, EXIT.general);
  }
  const keys = Object.keys(secrets);
  if (keys.length === 0) process.stderr.write(`quickie: warning: ${org}/${project}/${env} has no secrets\n`);

  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  delete childEnv.QUICKIE_TOKEN;
  const overridden = keys.filter((k) => childEnv[k] !== undefined && childEnv[k] !== secrets[k]);
  if (overridden.length > 0) process.stderr.write(`quickie: overriding ${overridden.join(", ")} from shell\n`);
  Object.assign(childEnv, secrets);

  return await runChild(argv, childEnv);
}
