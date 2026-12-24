import { isValidSlug, type TokenCreateResponse, type TokensListResponse } from "@hush/shared";
import { invalidateTokenById } from "../cache";
import { configDir, resolveOrgContext } from "../config";
import { CliError, EXIT } from "../errors";
import { orgPath, requestJson, requestNoContent } from "../http";

export type TokenCreateOpts = {
  api?: string;
  org?: string;
  name?: string;
  project?: string;
  env?: string;
  readOnly?: boolean;
  expiresDays?: string;
  expiresHours?: string;
  noExpiry?: boolean;
};

const DEFAULT_EXPIRES_DAYS = 90;

function wholeNumber(flag: string, raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new CliError(`${flag} must be a positive integer (got "${raw}")`, EXIT.usage);
  }
  return n;
}

/**
 * `hush token create --name N [-p P] [-e E] [--read-only] [--expires-hours H | --expires-days D | --no-expiry]` (PLAN D3, E).
 * Expires after 90 days unless told otherwise.
 * Prints ONLY the token to stdout; metadata goes to stderr.
 */
export async function tokenCreate(opts: TokenCreateOpts): Promise<number> {
  const name = opts.name?.trim();
  if (!name) {
    throw new CliError(
      "usage: hush token create --name <name> [-p project] [-e env] [--read-only] [--expires-hours N | --expires-days N | --no-expiry]",
      EXIT.usage,
    );
  }
  if (opts.env && !opts.project) {
    throw new CliError("-e/--env restriction requires -p/--project", EXIT.usage);
  }
  if (opts.project && !isValidSlug(opts.project)) {
    throw new CliError(`invalid project slug: ${opts.project}`, EXIT.usage);
  }
  if (opts.env && !isValidSlug(opts.env)) {
    throw new CliError(`invalid environment slug: ${opts.env}`, EXIT.usage);
  }

  if ([opts.noExpiry, opts.expiresDays !== undefined, opts.expiresHours !== undefined].filter(Boolean).length > 1) {
    throw new CliError("pass only one of --expires-hours, --expires-days and --no-expiry", EXIT.usage);
  }
  const expiresInHours = wholeNumber("--expires-hours", opts.expiresHours);
  const expiresInDays = opts.noExpiry
    ? undefined
    : expiresInHours !== undefined
      ? // An API that does not know hours yet falls back to this instead of to no expiry.
        Math.ceil(expiresInHours / 24)
      : (wholeNumber("--expires-days", opts.expiresDays) ?? DEFAULT_EXPIRES_DAYS);

  const ctx = await resolveOrgContext({ api: opts.api, org: opts.org });
  const body: {
    name: string;
    scope: "read" | "write";
    project?: string;
    env?: string;
    expiresInDays?: number;
    expiresInHours?: number;
  } = {
    name,
    scope: opts.readOnly ? "read" : "write",
  };
  if (opts.project) body.project = opts.project;
  if (opts.env) body.env = opts.env;
  if (expiresInDays !== undefined) body.expiresInDays = expiresInDays;
  if (expiresInHours !== undefined) body.expiresInHours = expiresInHours;

  const res = await requestJson<TokenCreateResponse>(ctx.apiUrl, ctx.token, orgPath(ctx.org, "/tokens"), {
    method: "POST",
    body,
  });

  // Token ONLY on stdout; all metadata on stderr (PLAN D3)
  process.stdout.write(`${res.token}\n`);

  const restriction = res.meta.projectSlug
    ? res.meta.envSlug
      ? `${res.meta.projectSlug}/${res.meta.envSlug}`
      : `${res.meta.projectSlug}/*`
    : "unrestricted";
  const expiry = res.meta.expiresAt ? `, expires ${res.meta.expiresAt}` : "";
  process.stderr.write(
    `Created token ${res.meta.id} (${res.meta.name}, scope=${res.meta.scope}, ${restriction}${expiry}). Shown once.\n`,
  );
  return 0;
}

/** `hush token ls [--json]` (PLAN D3, E). */
export async function tokenLs(opts: { api?: string; org?: string; json?: boolean }): Promise<number> {
  const ctx = await resolveOrgContext({ api: opts.api, org: opts.org });
  const res = await requestJson<TokensListResponse>(ctx.apiUrl, ctx.token, orgPath(ctx.org, "/tokens"));

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    return 0;
  }

  if (res.tokens.length === 0) {
    process.stderr.write(`No tokens in org ${ctx.org}.\n`);
    return 0;
  }

  const rows = res.tokens.map((t) => {
    const restriction = t.projectSlug ? (t.envSlug ? `${t.projectSlug}/${t.envSlug}` : `${t.projectSlug}/*`) : "*";
    const status = t.revokedAt ? "revoked" : t.expiresAt ? `exp ${t.expiresAt}` : "active";
    return [t.id, `hush_${t.displayPrefix}`, t.name, t.scope, restriction, t.lastUsedAt ?? "-", status];
  });
  const widths = [0, 1, 2, 3, 4, 5].map((col) => Math.max(...rows.map((r) => (r[col] ?? "").length)));
  for (const r of rows) {
    const line = [
      (r[0] ?? "").padEnd(widths[0] ?? 0),
      (r[1] ?? "").padEnd(widths[1] ?? 0),
      (r[2] ?? "").padEnd(widths[2] ?? 0),
      (r[3] ?? "").padEnd(widths[3] ?? 0),
      (r[4] ?? "").padEnd(widths[4] ?? 0),
      (r[5] ?? "").padEnd(widths[5] ?? 0),
      r[6] ?? "",
    ].join("  ");
    process.stdout.write(`${line}\n`);
  }
  return 0;
}

/** `hush token revoke ID` (PLAN D3, D6). */
export async function tokenRevoke(opts: { api?: string; org?: string }, id: string | undefined): Promise<number> {
  if (!id) throw new CliError("usage: hush token revoke <ID>", EXIT.usage);
  const ctx = await resolveOrgContext({ api: opts.api, org: opts.org });

  await requestNoContent(ctx.apiUrl, ctx.token, orgPath(ctx.org, `/tokens/${encodeURIComponent(id)}`), {
    method: "DELETE",
  });

  invalidateTokenById(configDir(), id);
  process.stderr.write(`Revoked token ${id}.\n`);
  return 0;
}
