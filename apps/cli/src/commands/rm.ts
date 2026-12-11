import { isValidSecretKey } from "@quickie/shared";
import { invalidateEntry } from "../cache";
import { type CommonFlags, configDir, resolveTarget } from "../config";
import { CliError, EXIT } from "../errors";
import { envPath, requestNoContent } from "../http";
import { readLine } from "../prompt";

/**
 * `quickie rm KEY [-y] [-p] [-e]` (PLAN D3, D6).
 * Confirms in a TTY unless `-y`. Invalidates cache on success.
 */
export async function rm(opts: CommonFlags & { yes?: boolean }, key: string | undefined): Promise<number> {
  if (!key) throw new CliError("usage: quickie rm <KEY> [-y] [-p project] [-e env]", EXIT.usage);
  if (!isValidSecretKey(key)) throw new CliError(`invalid secret key: ${key}`, EXIT.usage);

  const target = await resolveTarget(opts);

  if (process.stdin.isTTY && !opts.yes) {
    const answer = (await readLine(`Delete ${key} from ${target.org}/${target.project}/${target.env}? [y/N] `)).trim();
    if (!/^y(es)?$/i.test(answer)) {
      process.stderr.write("Aborted.\n");
      return 0;
    }
  }

  await requestNoContent(
    target.apiUrl,
    target.token,
    envPath(target.org, target.project, target.env, `/secrets/${encodeURIComponent(key)}`),
    { method: "DELETE" },
  );

  invalidateEntry(configDir(), {
    apiUrl: target.apiUrl,
    token: target.token,
    org: target.org,
    project: target.project,
    env: target.env,
  });

  process.stderr.write(`Deleted ${key} from ${target.org}/${target.project}/${target.env}.\n`);
  return 0;
}
