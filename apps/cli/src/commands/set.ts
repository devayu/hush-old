import { isValidSecretKey, isValidSecretValue, type SecretWriteResponse } from "@quickie/shared";
import { invalidateEntry } from "../cache";
import { type CommonFlags, configDir, resolveTarget } from "../config";
import { CliError, EXIT } from "../errors";
import { envPath, requestJson } from "../http";
import { mask } from "../mask";
import { readHidden } from "../prompt";

/**
 * `quickie set KEY` / `quickie set KEY=VALUE` `[-p] [-e]` (PLAN D3, D6).
 * Without a value: hidden prompt on TTY, else all of stdin with one trailing newline stripped.
 * `KEY=VALUE` warns on stderr about shell history and `ps`. Invalidates cache on success.
 */
export async function set(opts: CommonFlags, arg: string | undefined): Promise<number> {
  if (!arg) throw new CliError("usage: quickie set <KEY> | <KEY=VALUE> [-p project] [-e env]", EXIT.usage);

  let key: string;
  let value: string;
  const eq = arg.indexOf("=");
  if (eq !== -1) {
    key = arg.slice(0, eq);
    value = arg.slice(eq + 1);
    process.stderr.write(
      `quickie: warning: passing secret values on the command line exposes them in shell history and ps; prefer 'quickie set ${key}'\n`,
    );
  } else {
    key = arg;
    if (!isValidSecretKey(key)) throw new CliError(`invalid secret key: ${key}`, EXIT.usage);
    value = await readHidden(`Value for ${key}: `);
  }

  if (!isValidSecretKey(key)) throw new CliError(`invalid secret key: ${key}`, EXIT.usage);
  if (!isValidSecretValue(value)) throw new CliError(`value for ${key} exceeds 64 KiB limit`, EXIT.usage);

  const target = await resolveTarget(opts);
  const res = await requestJson<SecretWriteResponse>(
    target.apiUrl,
    target.token,
    envPath(target.org, target.project, target.env, `/secrets/${encodeURIComponent(key)}`),
    { method: "PUT", body: { value } },
  );

  invalidateEntry(configDir(), {
    apiUrl: target.apiUrl,
    token: target.token,
    org: target.org,
    project: target.project,
    env: target.env,
  });

  process.stderr.write(`Set ${res.key} (v${res.version}) = ${mask(value)}\n`);
  return 0;
}
