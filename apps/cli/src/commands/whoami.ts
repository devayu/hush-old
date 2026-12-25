import { type CommonFlags, findProjectFile, nonEmpty, resolveApiUrl, resolveTokenInfo } from "../config";
import { getMe } from "../http";
import { printable } from "../text";

/**
 * `hush whoami [--json]`.
 * Prints email, org, token name/scope/restriction, API URL, and resolved project/env.
 */
export async function whoami(opts: CommonFlags & { json?: boolean }): Promise<number> {
  const pf = findProjectFile()?.data;
  const apiUrl = resolveApiUrl(opts.api, pf);
  const tokenInfo = await resolveTokenInfo(apiUrl);
  const me = await getMe(apiUrl, tokenInfo.token);

  const org = nonEmpty(opts.org) ?? nonEmpty(process.env.HUSH_ORG) ?? nonEmpty(pf?.org) ?? me.orgs[0]?.slug ?? null;
  const project = nonEmpty(opts.project) ?? nonEmpty(process.env.HUSH_PROJECT) ?? nonEmpty(pf?.project) ?? null;
  const environment = nonEmpty(opts.env) ?? nonEmpty(process.env.HUSH_ENV) ?? nonEmpty(pf?.environment) ?? null;

  if (opts.json) {
    const out = {
      api: apiUrl,
      user: me.user,
      org,
      project,
      environment,
      token: me.token,
    };
    process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
    return 0;
  }

  const restriction = me.token?.projectSlug
    ? me.token.envSlug
      ? `${me.token.projectSlug}/${me.token.envSlug}`
      : `${me.token.projectSlug}/*`
    : "unrestricted";

  const lines = [
    `Email:       ${me.user.email}`,
    `Org:         ${org ?? "(none)"}`,
    `Token:       ${me.token ? `${printable(me.token.name)} (${me.token.scope}, ${restriction})` : "(session)"}`,
    `API:         ${apiUrl}`,
    `Project:     ${project ?? "(none)"}`,
    `Environment: ${environment ?? "(none)"}`,
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
  return 0;
}
