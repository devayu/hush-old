import { invalidateToken } from "../cache";
import { configDir, findProjectFile, forgetLogin, nonEmpty, resolveApiUrl, resolveTokenInfo } from "../config";
import { CliError, EXIT } from "../errors";
import { ensureOk, getMe, HttpFailure, orgPath, request, toCliError } from "../http";

/**
 * `hush logout [--keep-token]`.
 * Self-revokes the current token on the server (unless `--keep-token`),
 * deletes its cache directory, then removes the host entry from credentials and the keychain.
 */
export async function logout(opts: { api?: string; org?: string; keepToken?: boolean }): Promise<number> {
  const pf = findProjectFile()?.data;
  const apiUrl = resolveApiUrl(opts.api, pf);
  const tokenInfo = await resolveTokenInfo(apiUrl);

  if (!opts.keepToken) {
    let org = nonEmpty(opts.org) ?? nonEmpty(process.env.HUSH_ORG) ?? nonEmpty(pf?.org);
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
        process.stderr.write("hush: token is already revoked or invalid; clearing local credentials and cache\n");
      } else {
        throw toCliError(e);
      }
    }
  }

  invalidateToken(configDir(), tokenInfo.token);
  await forgetLogin(apiUrl);

  process.stderr.write(`Logged out of ${apiUrl}.\n`);
  return 0;
}
