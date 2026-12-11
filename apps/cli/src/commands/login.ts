import { findProjectFile, normalizeApiUrl, readCredentials, writeCredentials } from "../config";
import { CliError, EXIT } from "../errors";
import { getMe } from "../http";
import { readHidden } from "../prompt";

/** `quickie login [--api URL]`: token from stdin or a hidden prompt, validated with GET /v1/me. */
export async function login(opts: { api?: string }): Promise<number> {
  const pf = findProjectFile()?.data;
  const raw = opts.api ?? process.env.QUICKIE_API_URL ?? pf?.api;
  if (!raw) throw new CliError("pass --api <url> (or set QUICKIE_API_URL)", EXIT.usage);
  const apiUrl = normalizeApiUrl(raw);

  const token = (await readHidden("API token (create one on the dashboard Tokens page): ")).trim();
  if (!token.startsWith("qkt_")) throw new CliError("that is not a quickie token (expected qkt_…)", EXIT.usage);

  const me = await getMe(apiUrl, token);
  const org = me.orgs[0];
  if (!me.token || !org) throw new CliError("the API did not accept this as a token", EXIT.auth);

  const creds = readCredentials();
  creds.hosts[apiUrl] = { token, tokenId: me.token.id, orgSlug: org.slug };
  writeCredentials(creds);
  process.stderr.write(`Logged in to ${apiUrl} as ${me.user.email} (org ${org.slug}, token ${me.token.name}).\n`);
  return 0;
}
