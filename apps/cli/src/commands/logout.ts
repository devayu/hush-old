import { invalidateToken } from "../cache";
import {
  configDir,
  findProjectFile,
  nonEmpty,
  readCredentials,
  resolveApiUrl,
  resolveTokenInfo,
  writeCredentials,
} from "../config";
import { CliError, EXIT } from "../errors";
import { ensureOk, getMe, HttpFailure, orgPath, request, toCliError } from "../http";

/**
 * `quickie logout [--keep-token]` (PLAN D3, D6).
 * Self-revokes the current token on the server (unless `--keep-token`),
 * deletes its cache directory, then removes the host entry from credentials.
 */
export async function logout(opts: { api?: string; org?: string; keepToken?: boolean }): Promise<number> {
  const pf = findProjectFile()?.data;
  const apiUrl = resolveApiUrl(opts.api, pf);
  const creds = readCredentials();
  const tokenInfo = resolveTokenInfo(apiUrl);

  if (!opts.keepToken) {
    let org = nonEmpty(opts.org) ?? nonEmpty(process.env.QUICKIE_ORG) ?? nonEmpty(pf?.org);
    let tokenId = tokenInfo.tokenId;
    if (!tokenInfo.fromEnv && !org) org = tokenInfo.credOrgSlug;

    if (!org || !tokenId) {
      const me = await getMe(apiUrl, tokenInfo.token);
      if (!org) org = me.orgs[0]?.slug;
      if (!tokenId) tokenId = me.token?.id;
    }
    if (!org || !tokenId) {
      throw new CliError("could not determine token id or org for server-side revocation", EXIT.auth);
    }

    try {
      await ensureOk(
        await request(apiUrl, tokenInfo.token, orgPath(org, `/tokens/${encodeURIComponent(tokenId)}`), {
          method: "DELETE",
        }),
      );
    } catch (e) {
      if (e instanceof HttpFailure && e.status === 401) {
        process.stderr.write("quickie: token is already revoked or invalid; clearing local credentials and cache\n");
      } else {
        throw toCliError(e);
      }
    }
  }

  invalidateToken(configDir(), tokenInfo.token);

  if (apiUrl in creds.hosts) {
    delete creds.hosts[apiUrl];
    writeCredentials(creds);
  }

  process.stderr.write(`Logged out of ${apiUrl}.\n`);
  return 0;
}
