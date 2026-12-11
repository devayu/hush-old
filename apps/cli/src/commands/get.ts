import { isValidSecretKey, type SecretRevealResponse } from "@quickie/shared";
import { type CommonFlags, resolveTarget } from "../config";
import { CliError, EXIT } from "../errors";
import { envPath, requestJson } from "../http";

/**
 * `quickie get KEY [-p] [-e]` (PLAN D3).
 * Prints raw value to stdout with a trailing newline only if stdout is a TTY.
 * Never uses the cache; audited as reveal.
 */
export async function get(opts: CommonFlags, key: string | undefined): Promise<number> {
  if (!key) throw new CliError("usage: quickie get <KEY> [-p project] [-e env]", EXIT.usage);
  if (!isValidSecretKey(key)) throw new CliError(`invalid secret key: ${key}`, EXIT.usage);

  const target = await resolveTarget(opts);
  const res = await requestJson<SecretRevealResponse>(
    target.apiUrl,
    target.token,
    envPath(target.org, target.project, target.env, `/secrets/${encodeURIComponent(key)}`),
  );

  process.stdout.write(res.value);
  if (process.stdout.isTTY) process.stdout.write("\n");
  return 0;
}
