import { DEFAULT_API_URL } from "@hush/shared";
import {
  findProjectFile,
  isKnownHost,
  nonEmpty,
  normalizeApiUrl,
  PROJECT_FILE,
  readCredentials,
  writeCredentials,
} from "../config";
import { CliError, EXIT } from "../errors";
import { getMe } from "../http";
import { readHidden } from "../prompt";

/** `hush login [--api URL]`: token from stdin or a hidden prompt, validated with GET /v1/me. */
export async function login(opts: { api?: string }): Promise<number> {
  const pf = findProjectFile()?.data;
  const chosen = nonEmpty(opts.api) ?? nonEmpty(process.env.HUSH_API_URL);
  const apiUrl = normalizeApiUrl(chosen ?? nonEmpty(pf?.api) ?? DEFAULT_API_URL);

  // With a TTY the prompt names the host, so the user decides. Piped input has no such moment.
  if (!chosen && apiUrl !== DEFAULT_API_URL && !process.stdin.isTTY && !isKnownHost(apiUrl)) {
    throw new CliError(`${apiUrl} is only named by ${PROJECT_FILE}; if you trust it, pass --api ${apiUrl}`, EXIT.usage);
  }

  const token = (await readHidden(`API token for ${apiUrl} (create one on the dashboard Tokens page): `)).trim();
  if (!token.startsWith("hush_")) throw new CliError("that is not a hush token (expected hush_…)", EXIT.usage);

  const me = await getMe(apiUrl, token);
  const org = me.orgs[0];
  if (!me.token || !org) throw new CliError("the API did not accept this as a token", EXIT.auth);

  const creds = readCredentials();
  creds.hosts[apiUrl] = { token, tokenId: me.token.id, orgSlug: org.slug };
  writeCredentials(creds);
  process.stderr.write(`Logged in to ${apiUrl} as ${me.user.email} (org ${org.slug}, token ${me.token.name}).\n`);
  return 0;
}
