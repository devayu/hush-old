# quickie - v1 plan (single source of truth)

quickie is a personal-first developer secrets manager. You create a project in the dashboard, add secrets per environment, then run `quickie run -- npm run dev` in any Node or Next.js repo, and the secrets are injected into the child process without being written to disk. This document is the complete v1 spec. Where this document and any other note disagree, this document wins. Visual design of the dashboard is governed by a separate designer brief; this plan fixes routes, data, behaviour and security.

## Decisions made

| # | Decision | Choice | Why |
|---|---|---|---|
| 1 | Repo shape | Bun workspaces monorepo: `apps/api`, `apps/web`, `apps/cli`, `packages/shared` | One toolchain for install, test, SQLite and CLI binaries |
| 2 | API framework | Hono on Bun | Small, typed, `app.request()` makes in-process tests trivial |
| 3 | Database | SQLite (`bun:sqlite`, WAL) on the VPS disk | One user, no DB daemon, backup is a file; Postgres path documented in F4 |
| 4 | ORM / migrations | Drizzle + drizzle-kit | Thin, SQL-first, has both sqlite and pg dialects and a Better Auth adapter |
| 5 | Dashboard | Next.js 16 App Router on Vercel, Tailwind, shadcn/ui | Boring, native on Vercel, server components keep API calls server-side |
| 6 | Human auth | Better Auth, mounted inside the Hono API process | Users and sessions in our own DB, self-hostable, no second user store |
| 7 | Browser to API | Browser talks only to the Vercel origin; Next server code calls the VPS | First-party cookie, no CORS, no SameSite=None, works on `*.vercel.app` |
| 8 | CLI / machine auth | First-party `api_tokens` rows, `qkt_` prefix, sha256-hashed | Independent of the auth library; 256-bit tokens need no slow hash |
| 9 | Secret encryption | Envelope: XChaCha20-Poly1305 via `@noble/ciphers`, one DEK per secret version, DEK wrapped by master key | Audited pure JS, 192-bit random nonces, cheap key rotation, no cloud KMS |
| 10 | Master key custody | Keyring file on VPS, injected via systemd `LoadCredential=` | Not in env or `/proc/*/environ`; losing it means all secrets are lost |
| 11 | CLI runtime | TypeScript compiled with `bun build --compile` to 4 static binaries | Fast startup, no Node version coupling, one-line install |
| 12 | Env precedence in `run` | quickie values override existing process env, names of overridden keys printed to stderr | Same command, same env on every machine; stale shell exports are the classic bug |
| 13 | CLI cache | Encrypted per-entry cache for `run`, key in the OS keychain, 60 s TTL with ETag revalidation, 72 h bounded offline use; disabled (never plaintext) without a keychain; prod environments always revalidate and never use stale entries | Zero-request repeat runs and survivable API outages without putting plaintext secrets on disk; prod is exempt so a revoked token or outage never runs prod on unverified secrets |
| 14 | Backups | Litestream continuous replication to Cloudflare R2; master key never in the bucket | Free tier, point-in-time restore, separates ciphertext from key |
| 15 | Tests / lint | `bun test`, Biome | Built in; one dependency for lint and format |
| 16 | Project list stats | `projects.secrets_updated_at` bumped by every secret write; counts from two grouped aggregates on one covering index | Truthful "Updated" sort without scanning ciphertext; rename does not look like secret activity |
| 17 | "Missing" semantics | Union-based, computed by the server: env E is missing K if any other env in the project has K | "Fewer keys" hides envs that have the same count but different keys |
| 18 | Actor display | Snapshot `*_by_type/_id/_name` on secret rows and `actor_name`/`actor_token_prefix` on audit rows | Display survives deleted users and revoked tokens; no joins on hot lists |
| 19 | Wrong master key at boot | API starts in locked mode: `/healthz` 503 with `kek:false`, every other route 503 `kek_unavailable` | No writes under a wrong key, and monitoring sees why instead of a restart loop |
| 20 | Passwords | Change password in v1 (signed in, Better Auth endpoint); forgot-password reset out; recovery is `admin set-password` | Reset needs an email provider; change is free; one user can reach the VPS |

## A. v1 scope

IN:
- Email and password sign-in to the dashboard; sessions in our DB. Public signup is closed after the first user (`QUICKIE_SIGNUP=first-user`).
- One personal org per user, created on signup. Tables are multi-tenant from day one.
- Projects; each project gets `dev`, `staging`, `prod` environments on creation; more can be added.
- Secrets CRUD in the dashboard; paste-a-.env bulk import; copy all secrets from another project/environment (copy, not link).
- Secret history: last 10 versions kept per key, listable and restorable via API.
- Version history in the dashboard (read-only, newest 10) and confirmed restore are in v1.
- CLI: `login logout whoami init run pull ls get set rm import token create|ls|revoke cache clear`.
- CLI local cache for `run` (D6): encrypted at rest with a key held in the OS keychain, TTL plus ETag revalidation, bounded and loudly announced offline use for non-prod environments; prod runs never use a stale entry.
- Scoped API tokens (read/write, optional project and environment restriction, optional expiry), dashboard page to manage them.
- Audit log of every write, reveal, copy, export, login and token event; read-only dashboard page filterable by group and project.
- Projects list with per-project stats; per-project comparison matrix (keys x environments, version per cell, union-based missing keys); missing-keys nudge in the secrets workspace.
- Change password while signed in (account menu dialog). API health banner in the dashboard shell.
- Admin script on the VPS: `gen-key create-user set-password create-project set-secret create-token disable-user rotate-kek purge-user`.

OUT (not v1):
- Billing, teams UI, invites, roles UI, SSO, OAuth sign-in, TOTP, passkeys.
- Forgot-password / email reset and any outbound email (recovery is `admin set-password` on the VPS).
- Secret references or inheritance between projects or environments.
- SDK, `--format vercel`, pushing to Vercel/GitHub/Fly, webhooks, automatic rotation of third-party keys.
- Storing the CLI token in the OS keychain (only the cache key goes there), device-code login, Windows binaries.
- Secret rename (rename = delete + create).

## B. Data model

All tables live in `apps/api/src/db/schema.ts` (Drizzle `sqlite-core`). Conventions:
- IDs: `text` UUIDv7 from `newId()` in `apps/api/src/ids.ts` (wraps `Bun.randomUUIDv7()`); time-ordered.
- Timestamps: `integer(..., { mode: "timestamp_ms" })` (epoch ms in SQL, `Date` in TS).
- Binary: `blob(..., { mode: "buffer" })`.
- TS property names are camelCase, SQL column names are snake_case. Better Auth fields therefore need no field mapping, only `user.modelName = "users"`.
- Every tenant-owned table carries `org_id` so later Postgres row-level security is a policy, not a migration.
- Foreign keys on; `ON DELETE CASCADE` only where stated.

### B1. Identity (Better Auth owned, our names)

`users`:
| column | type | notes |
|---|---|---|
| id | text pk | UUIDv7 via Better Auth `advanced.database.generateId` |
| name | text not null | |
| email | text not null unique | |
| email_verified | integer (boolean) not null default 0 | |
| image | text null | |
| created_at, updated_at | integer ts not null | |
| disabled_at | integer ts null | Better Auth `additionalFields.disabledAt`, `input: false` |

`session`: id text pk; token text not null unique; user_id text not null fk users cascade; expires_at ts; ip_address text null; user_agent text null; created_at, updated_at ts. Index on user_id.

`account`: id text pk; account_id text not null; provider_id text not null; user_id text fk users cascade; access_token, refresh_token, id_token text null; access_token_expires_at, refresh_token_expires_at ts null; scope text null; password text null (Better Auth default scrypt hash); created_at, updated_at ts.

`verification`: id text pk; identifier text; value text; expires_at ts; created_at, updated_at ts.

Generate the reference shape with `bunx @better-auth/cli generate` and reconcile into `schema.ts` with the names above.

### B2. Tenancy and resources

`orgs`: id text pk; slug text not null unique; name text not null; plan text not null default `'free'` (billing seam); created_at ts; deleted_at ts null.

`org_members`: org_id text fk orgs cascade; user_id text fk users cascade; role text not null check in (`owner`,`admin`,`member`,`viewer`); created_at ts. PK (org_id, user_id).

`project_members` (seam, unused in v1; policy falls back to org role): project_id text fk projects cascade; user_id text fk users cascade; role text check in (`admin`,`member`,`viewer`); PK (project_id, user_id).

`projects`: id text pk; org_id text fk orgs; slug text not null; name text not null; created_by text not null; created_at, updated_at ts; secrets_updated_at ts not null (set to created_at on insert); deleted_at ts null. Partial unique index `(org_id, slug) WHERE deleted_at IS NULL`. **`secrets_updated_at` is set to `now` in the same transaction as every secret create, update, delete, batch/import, restore and copy into the project**; `updated_at` changes only on project rename. The projects list sorts by and displays `secrets_updated_at`.

`environments`: id text pk; org_id text; project_id text fk projects cascade; slug text not null; name text not null; position integer not null; revision integer not null default 0; created_at ts. Unique `(project_id, slug)`. `revision` is incremented in the same transaction as any secret write in that environment; it drives the export ETag.

`secrets`: id text pk; org_id; project_id; environment_id text fk environments cascade; key text not null; version integer not null; ciphertext blob not null; wrapped_dek blob not null; kek_id text not null; enc_alg integer not null default 1; created_by_type, updated_by_type text not null check in (`user`,`token`,`system`); created_by_id, updated_by_id text null; created_by_name, updated_by_name text not null; created_at, updated_at ts. Unique `(environment_id, key)`. Index `(kek_id)`. Covering index `secrets_stats_idx (org_id, project_id, environment_id, key)` for the list aggregates (E). Actor snapshot: `name` = user email, token `name`, or `admin` for the admin script; written at write time and never rewritten.

`secret_versions`: id text pk; secret_id text (no fk, survives delete); org_id; project_id; environment_id text fk environments cascade; key; version integer; ciphertext blob; wrapped_dek blob; kek_id text; enc_alg integer; deleted integer not null default 0 (1 = this row captured a delete); created_by_type, created_by_id, created_by_name (same snapshot rules as `secrets`); created_at ts. Index `(environment_id, key, version)`. Before every update or delete of a `secrets` row, its current row is copied here. Retention: after insert, delete all but the 10 newest rows for `(environment_id, key)`.

`api_tokens`: id text pk; org_id text fk orgs cascade; user_id text fk users cascade; name text not null; token_hash text not null unique (hex sha256); display_prefix text not null (first 6 chars after `qkt_`); scope text not null check in (`read`,`write`); project_id text null fk projects cascade; environment_id text null fk environments cascade; expires_at ts null; last_used_at ts null; last_used_ip text null; created_at ts; revoked_at ts null.

`audit_log`: id text pk (UUIDv7); org_id text not null (`"-"` when no org is known); actor_type text check in (`user`,`token`,`system`,`anonymous`); actor_id text null; actor_name text null (email, token name, `admin`); actor_token_prefix text null (`qkt_` + display_prefix); action text not null; action_group text not null; project_id, environment_id text null; project_slug, environment_slug, secret_key text null (snapshots); target text null (token id or email for auth/token events); ip, user_agent, request_id text null; metadata text null (JSON); created_at ts. Indexes `(org_id, id DESC)` and `(org_id, action_group, id DESC)`.
Action vocabulary (closed enum `AuditAction` in `packages/shared/src/types.ts`), with its `action_group`:
- `writes`: `project.create project.update project.delete env.create env.delete secret.create secret.update secret.delete secret.restore secrets.batch secrets.copy kek.rotate`
- `reveals`: `secret.reveal` (one value shown in the dashboard or `quickie get`) and `secrets.export` (bulk fetch by CLI/dashboard). Listing keys is not audited.
- `auth`: `auth.login auth.login_failed auth.login_disabled auth.logout auth.password_change user.disable user.password_set`
- `tokens`: `token.create token.revoke token.auth_failed`
`secrets.batch` metadata `{created:[keys], updated:[keys], deleted:[keys]}`; `secrets.copy` metadata `{fromProject, fromEnv, copied, skipped}`. **Never stored in audit rows, logs or metadata: secret values (not even hashed or their length), tokens, passwords, cookies, ciphertext.**

`kek_canary`: kek_id text pk; ciphertext blob not null; created_at ts.

### B3. Validation (`packages/shared/src/names.ts`)
- `SECRET_KEY_RE = /^[A-Z_][A-Z0-9_]{0,255}$/`. Uppercase only, to avoid case-only collisions. Keys starting with `QUICKIE_` are rejected (reserved).
- Value: UTF-8 string, max 65536 bytes, newlines allowed.
- `SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/` for orgs, projects, environments.
- Limits: 1000 secrets per environment; batch max 500 keys; request body max 1 MiB.

### B4. Delete semantics
- Secrets: hard delete from `secrets`; the last value stays in `secret_versions` (deleted=1) as undo, subject to the 10-version retention.
- Environments: hard delete; returns 409 if it has secrets unless `?force=true`; cascades secrets and versions.
- Projects and orgs: soft delete (`deleted_at`); resources under them return 404; `admin purge-project` hard-deletes.
- Users: never hard-deleted by the app; see C3.

### B5. Envelope encryption (`apps/api/src/crypto/`)
- Library: `@noble/ciphers` `xchacha20poly1305` (import `"@noble/ciphers/chacha.js"`); randomness from `crypto.getRandomValues`.
- Keyring file format: one key per line `<kek_id>:<base64 of 32 bytes>`; `kek_id` matches `^[a-z0-9]{1,16}$`; the first line is the primary (used for new writes). `bun run admin gen-key --id k1` prints a new line.
- Per secret write (create, update, restore, copy, batch):
  1. `dek = 32 random bytes`, new for every version.
  2. `aad = utf8("quickie/v1|" + [orgId, projectId, environmentId, secretId, key, version].join("|"))`.
  3. `ciphertext = n1(24 random bytes) || xchacha20poly1305(dek, n1, aad).encrypt(utf8(value))`.
  4. `wrapped_dek = n2(24 random bytes) || xchacha20poly1305(kek[primary], n2, aad || utf8("|dek|" + kekId)).encrypt(dek)`.
  5. Store `ciphertext, wrapped_dek, kek_id, enc_alg = 1`. Zero the `dek` buffer after use.
- AAD effect: a row moved to another org, project, environment, key, secret id or version fails to decrypt. `secretId` stops an old row being replayed after delete and recreate.
- Restore and copy always decrypt with the source context and re-encrypt with a fresh DEK under the target context.
- Canary: on boot, for each keyring key, decrypt `kek_canary` (plaintext `quickie-kek-canary`, AAD `quickie/v1|canary|<kekId>`, encrypted directly with the KEK). Missing row: create it. Any failure: log `kek_canary_mismatch` and start in **locked mode**: `/healthz` returns 503 with `kek:false`, every other route (including `/api/auth/*`) returns 503 `kek_unavailable`. This stops writes under a wrong key while monitoring still sees the cause. `/healthz` re-decrypts the primary canary on every call (microseconds), so `kek` reflects a real decryption, not a boot flag.
- Rotation (`bun run admin rotate-kek`):
  1. Add the new key as the first line of the keyring file and restart the API.
  2. Run `rotate-kek`: re-wraps every `wrapped_dek` in `secrets` and `secret_versions` whose `kek_id` is not primary, 500 rows per transaction; values are not re-encrypted. Writes `kek.rotate` audit.
  3. When `select count(*) from secrets where kek_id = 'old'` and the same query on versions both return 0, remove the old line and restart.
- **Master key loss is permanent data loss. There is no recovery path: no escrow, no reset, no support.** Keep two copies outside the VPS and outside the backup bucket: one in a password manager, one offline (printed or on a USB stick).
- `BETTER_AUTH_SECRET` loss only logs everyone out (sessions become invalid); it is recoverable.

Signatures (`apps/api/src/crypto/envelope.ts`, `keyring.ts`):
- `type Keyring = { primaryId: string; keys: Map<string, Uint8Array> }`
- `parseKeyring(text: string): Keyring` - throws on bad id, bad base64, wrong length, duplicates, empty.
- `type AadCtx = { orgId: string; projectId: string; environmentId: string; secretId: string; key: string; version: number }`
- `type Sealed = { ciphertext: Uint8Array; wrappedDek: Uint8Array; kekId: string; encAlg: 1 }`
- `sealSecret(value: string, ctx: AadCtx, kr: Keyring): Sealed`
- `openSecret(s: Sealed, ctx: AadCtx, kr: Keyring): string` - throws `DecryptError` (no detail about which step failed).
- `rewrapDek(s: Sealed, ctx: AadCtx, kr: Keyring): Sealed`
- `checkCanaries(db, kr): void`

## C. Auth model

For the user, in one sentence: use Better Auth, running inside the API on your VPS and reached through a same-origin proxy on Vercel - your users and sessions stay in your own database, it works on a bare `*.vercel.app` domain, and anyone can self-host it later without a Clerk account.

### C1. Choice: Better Auth over Clerk
| | Better Auth (chosen) | Clerk (rejected) |
|---|---|---|
| Cross-origin | No friction with the proxy in C2 | Bearer JWT to the VPS works and verifies offline (`@clerk/backend` `verifyToken` + `jwtKey`, ~0 ms), but a production instance needs a domain you own |
| Sessions in our DB | Yes, `session` table; revoke = delete row, effective next request | No; revocation only bites when the ~60 s token expires |
| Source of truth for users | One: `users` | Two: needs `external_subject` + webhook or lazy upsert; Clerk Organizations would duplicate `orgs` |
| Self-host / open source | Built in | Every self-hoster needs a Clerk account; not self-hostable; a blocker for an open-source secrets manager |
| Cost we accept | We own password reset, email verification, future 2FA plugins, IP config for its rate limiter | n/a |

### C2. Sessions across Vercel and the VPS
The browser only ever talks to the Vercel origin. Two server-side paths reach the VPS:

1. Auth proxy `apps/web/app/api/auth/[...all]/route.ts` (GET and POST) forwards to `${QUICKIE_API_URL}/api/auth/<rest>`:
   - Forwards method, body, query and headers `cookie`, `origin`, `content-type`, `user-agent`, `accept`.
   - Drops any incoming `x-quickie-*` header, then adds `X-Quickie-Proxy-Secret: <QUICKIE_PROXY_SECRET>` and `X-Quickie-Client-IP: <first entry of x-forwarded-for>`.
   - Uses `redirect: "manual"`; copies status, body, `content-type`, `location`, `retry-after`, `x-retry-after` and every value of `res.headers.getSetCookie()` onto the response, with `Cache-Control: no-store`.
   - Logic lives in `apps/web/lib/auth-proxy.ts` `forwardAuth(req: Request, deps: { apiUrl: string; proxySecret: string; fetch: typeof fetch }): Promise<Response>` using only Web `Request`/`Response`, so it is unit-testable; `route.ts` only wires env vars.
   - Result: the cookie `__Secure-quickie.session_token` (plain `quickie.session_token` on http in dev) is host-only on the UI origin, HttpOnly, Secure, SameSite=Lax, HMAC-signed with `BETTER_AUTH_SECRET`.
2. Dashboard data `apps/web/lib/api.ts` (`import "server-only"`): server components and server actions call `${QUICKIE_API_URL}/v1/...` with headers `Cookie` (only cookies whose name starts with `quickie.` or `__Secure-quickie.`), `X-Quickie-Proxy-Secret`, `X-Quickie-Client-IP`, `X-Request-Id` (new UUID). Server-to-server calls are not subject to browser cookie rules.
   - Signature: `apiFetch<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T>`; always `cache: "no-store"` and `AbortSignal.timeout(5000)`; throws `ApiError { status: number; code: string; message: string; requestId?: string; retryAfterSeconds?: number }`. `retryAfterSeconds` comes from the body, else the `Retry-After` header. On 401 the caller does `redirect("/login")`.
   - **Network error, DNS failure, the 5 s timeout, or a 502/503/504 without our JSON error body: `apiFetch` synthesises `ApiError { status: 503, code: "api_unreachable" }`**; the shell renders the degraded banner instead of an error page. The pure core is `apps/web/lib/api-core.ts` `createApiFetch(deps: { apiUrl; proxySecret; fetch; timeoutMs })`; `api.ts` adds `server-only`, cookies and client IP.
3. Health `apps/web/app/api/health/route.ts` (public, `dynamic = "force-dynamic"`): server-side `fetch(${QUICKIE_API_URL}/healthz, { cache: "no-store", signal: AbortSignal.timeout(3000) })`, returns `{ status: "ok" | "degraded" | "down", latencyMs: number, version: string | null }` with `Cache-Control: no-store` (`ok` = 200 and `ok:true`; `degraded` = 503 body; `down` = network error or timeout). The dashboard shell polls it every 30 s while `document.visibilityState === "visible"`, immediately after any `api_unreachable`, and shows the banner while `status !== "ok"`.

Better Auth configuration (`apps/api/src/auth/better-auth.ts`, `createAuth(db, config)`):
- `baseURL: config.uiOrigin` (the origin the browser sees); `basePath: "/api/auth"`; `trustedOrigins: [config.uiOrigin]`; `secret: config.betterAuthSecret`. Better Auth's Origin check on POST is the CSRF defence, so the proxy must forward `origin`.
- `database: drizzleAdapter(db, { provider: "sqlite", schema: { users, session, account, verification } })`; `user: { modelName: "users", additionalFields: { disabledAt: { type: "date", required: false, input: false } } }`.
- `emailAndPassword: { enabled: true }` with default scrypt hashing.
- `advanced: { cookiePrefix: "quickie", database: { generateId: () => newId() }, ipAddress: { ipAddressHeaders: ["x-quickie-client-ip"] } }`.
- `session: { expiresIn: 60*60*24*14, updateAge: 60*60*24 }`; `cookieCache` off so revocation is immediate.
- `rateLimit: { enabled: true, storage: "memory", window: 60, max: 100, customRules: { "/sign-in/email": { window: 60, max: 5 }, "/sign-up/email": { window: 3600, max: 3 } } }`. `enabled: true` is explicit so tests exercise it.
- `databaseHooks.user.create.before` and `.after`: see C3. `databaseHooks.session.create.before`: load the user; if `disabledAt` is set, `throw new APIError("FORBIDDEN", { code: "user_disabled", message: "This account is disabled." })`. It runs after password verification, so a wrong password still gets the generic invalid-credentials 401 and disabled status never leaks to someone without the password.
- `hooks.after` (`createAuthMiddleware` from `better-auth/api`), keyed on `ctx.path`, writes `auth.login`, `auth.login_failed`, `auth.login_disabled`, `auth.logout`, `auth.password_change` audit rows.
- Password change: built-in `POST /api/auth/change-password { currentPassword, newPassword, revokeOtherSessions: true }` through the auth proxy; new password min 12 chars (`emailAndPassword.minPasswordLength: 12`).
- Plugins not used: `bearer`, `apiKey`, `organization`, `admin`. Our own tables cover these.
- Mounted in `apps/api/src/app.ts`: `app.on(["GET","POST"], "/api/auth/*", proxyGate, (c) => normalizeAuthResponse(auth.handler(c.get("authRequest"))))`. `normalizeAuthResponse` rewrites a Better Auth 429 into our error shape with `code: "rate_limited"` and `retryAfterSeconds` (from `X-Retry-After`) and sets both `Retry-After` and `X-Retry-After`; it rewrites the `user_disabled` 403 into `{error:{code:"user_disabled",...}}`; other responses pass through untouched.

`proxyGate` (`apps/api/src/middleware/proxyGate.ts`): if `X-Quickie-Proxy-Secret` is missing or not equal (constant-time compare) to `config.proxySecret`, respond 404 `not_found`. Otherwise build a new `Request` from `c.req.raw` with `x-quickie-client-ip` kept and the proxy-secret header removed, store it as `authRequest`. Direct sign-in attempts against the VPS therefore get 404.

Custom domain: not required. UI on `https://<proj>.vercel.app` and API on `https://<ip-with-dashes>.sslip.io` work, because the cookie is first-party on the vercel.app host (on the Public Suffix List, so other vercel.app sites cannot read it). Direct browser-to-VPS calls are rejected by design: they would need `SameSite=None; Secure` third-party cookies between unrelated sites, which Safari ITP blocks and Chrome may block. Later cost of no domain: passkeys and OAuth callbacks bind to the vercel.app host; moving domain means re-registering passkeys and updating callbacks, and everyone signs in again.

### C3. One source of truth for users
- Better Auth's user model is our `users` table. No `external_subject`, no webhook, no sync; `users.id` is the identity everywhere. Logins live in `account` (`account.user_id -> users.id`).
- `databaseHooks.user.create.before`: throw `APIError("FORBIDDEN", { message: "signup_closed" })` (from `better-auth/api`) unless `config.signupMode === "open"`, or `config.signupMode === "first-user"` and `select count(*) from users` is 0.
- `databaseHooks.user.create.after`: `ensurePersonalOrg(userId)` - idempotent; if the user has no `org_members` row, create `orgs` (slug = email local part lowercased, `[^a-z0-9]` to `-`, trimmed to 40 chars, `-` + 4 random base36 chars appended on collision; name `Personal`) and an `owner` membership in one transaction. `web-session.ts` also calls it when a valid session user has no membership (covers a crash between the two writes).
- First user: `bun run admin create-user --email <e> --name <n>` (password via hidden prompt) calls `auth.api.signUpEmail` in-process. Run it before setting the Vercel env vars in production.
- Removal: Better Auth `deleteUser` stays disabled. `admin disable-user --email` sets `users.disabled_at`, deletes the user's `session` rows, sets `revoked_at` on their `api_tokens`, writes `user.disable`. Both auth paths reject a disabled user; sign-in returns 403 `user_disabled` (C2) and sets no cookie. Recovery for a forgotten password: `admin set-password --email` (hidden prompt) hashes with Better Auth's hasher (`auth.$context` password hash), updates the `credential` account row, deletes the user's sessions, writes `user.password_set`. `admin purge-user --email` hard-deletes only if every org the user owns has another owner or is soft-deleted; audit rows keep `actor_id` as a dangling string by design.

### C4. Two auth paths, separate code
- `apps/api/src/auth/web-session.ts`: imports only `./better-auth`. `verifyWebSession(c): Promise<Principal | null>`. Considered only when `X-Quickie-Proxy-Secret` is valid. Calls `auth.api.getSession({ headers })`; rejects if `user.disabledAt` is set.
- `apps/api/src/auth/api-token.ts`: must not import `better-auth`. `verifyApiToken(c, bearer: string): Promise<Principal>`. Token format `qkt_` + base64url(32 random bytes) (43 chars). Looks up `sha256(token)` hex in `api_tokens.token_hash`; rejects revoked, expired, or owner disabled; updates `last_used_at` and `last_used_ip` only if the stored value is older than 60 s. sha256 is enough because the token has 256 bits of entropy (brute force infeasible) and the hot path needs a fast hash; a DB leak still yields no usable token.
- `apps/api/src/auth/principal.ts`: `authenticate` middleware. If `Authorization` is present, use the token path only (non-`qkt_` or invalid = 401; never fall back to session). Otherwise use the session path. Neither = 401 `unauthenticated`. Failed token auth writes `token.auth_failed` (no org; stored with org_id `"-"`) at most once per IP per minute.
- `Principal = { kind: "session"; userId: string; sessionId: string } | { kind: "token"; userId: string; tokenId: string; orgId: string; scope: "read" | "write"; projectId: string | null; environmentId: string | null }`.
- `biome.json` `noRestrictedImports`: `better-auth` and `better-auth/*` are forbidden in `apps/api/**` except `src/auth/better-auth.ts`, `src/auth/web-session.ts`, `src/app.ts`, `src/admin.ts`.
- CLI tokens are always `api_tokens` rows, never Better Auth sessions.

### C5. Authorisation (`apps/api/src/auth/policy.ts`)
`authorize(p: Principal, action: Action, res: { orgId: string; projectId?: string; environmentId?: string; tokenId?: string }, role: Role): void` throws `HttpError(403|404)`.

Actions: `org.read project.read project.write env.write secret.list secret.read secret.export secret.write token.read token.manage audit.read`.
- Role grants: `owner`, `admin` = all. `member` = all except `audit.read`. `viewer` = `org.read project.read secret.list token.read`.
- Token scope grants: `read` = `org.read project.read secret.list secret.read secret.export`. `write` = read plus `project.write env.write secret.write`; plus `token.read token.manage audit.read` only when the token has no project and no environment restriction.
- Effective permission = role grants intersected with scope grants (role of the token owner, read live).
- Token restriction: `projectId` or `environmentId` set and the resource differs = 404. Restricted tokens cannot create projects (403). Project lists for restricted tokens contain only their project.
- Any token may revoke itself (`DELETE /v1/orgs/:org/tokens/:id` where id = own tokenId).
- New tokens cannot exceed the creator: a token creator can only mint scope less than or equal to its own scope, within its own restriction.

### C6. Per-request order on `/v1/*`
1. `requestId` (reads `X-Request-Id` if it is a UUID, else new; echoed in response).
2. `clientIp`: `x-quickie-client-ip` if proxy secret valid; else rightmost `X-Forwarded-For` entry if the socket peer is 127.0.0.1 or ::1 (Caddy); else socket address.
3. `bodyLimit` 1 MiB.
4. `authenticate` -> `Principal`.
5. `rateLimit` per principal: 600 req/min.
6. Resolve org by slug; `org_members(org_id, user_id)` lookup; no row or org deleted = 404. Token principals: `org.id` must equal `token.orgId` else 404.
7. Resolve project `WHERE org_id = ? AND slug = ? AND deleted_at IS NULL`, then environment by `(project_id, slug)`; missing = 404.
8. `authorize(principal, action, resource, role)`.
9. Handler; writes audit via `audit(c, action, fields)` in the same transaction as the write.

Resources from another org always return 404, never 403, so IDs and slugs cannot be enumerated.

Dashboard route protection: `apps/web/proxy.ts` (the Next.js 16 name for middleware) only checks that the session cookie exists via `getSessionCookie(request, { cookiePrefix: "quickie" })` from `better-auth/cookies` and redirects to `/login` if absent. Its matcher excludes `/login`, `/api/auth/*`, `/api/health` and static assets. The VPS does all real checks.
No redirect loops: `/login` never redirects based on cookie presence; it always renders the form. A sign-in that returns `user_disabled` renders "This account is disabled" on `/login` and stays there; neither `proxy.ts` nor `apiFetch` redirects on `user_disabled` (only on 401, and a disabled user's sessions are already deleted, so their next request is a plain 401 to `/login`).

### C7. Rate limits
- Better Auth limiter (C2) for `/api/auth/*`: sign-in 5/min per IP, sign-up 3/hour per IP, everything else 100/min per IP.
- Own limiter `apps/api/src/middleware/rateLimit.ts`, in-memory token bucket (single process is enough): failed token auth 30/min per IP; authenticated traffic 600/min per principal (userId or tokenId).
- Over limit: 429 with headers `Retry-After` and `X-Retry-After` (seconds) and body `{error:{code:"rate_limited", message, requestId, retryAfterSeconds}}`, for both limiters (Better Auth's via `normalizeAuthResponse`). The auth proxy and `apiFetch` pass these through so the UI countdown never parses headers alone.
- All IP-keyed limits read `c.get("clientIp")` from C6 step 2.

## D. CLI (`apps/cli`)

### D1. Files
- `.quickie.json` (committed; no secrets), found by walking up from cwd until a `.git` directory or the filesystem root:
  `{ "api": "https://api.example.com", "org": "personal-ab12", "project": "my-app", "environment": "dev", "required": ["DATABASE_URL"] }` - `required` is optional.
- Credentials: `${QUICKIE_CONFIG_DIR ?? (XDG_CONFIG_HOME ?? ~/.config) + "/quickie"}/credentials.json`, file mode 0600, directory 0700, refused if the file is group- or world-readable:
  `{ "version": 1, "hosts": { "<apiUrl>": { "token": "qkt_...", "tokenId": "...", "orgSlug": "..." } } }`.

### D2. Resolution precedence (first match wins)
- API URL: `--api` > `QUICKIE_API_URL` > `.quickie.json api` > the only host in credentials (more than one host = error).
- Token: `QUICKIE_TOKEN` > credentials for the resolved API URL. No `--token` flag: argv is visible in `ps` and shell history.
- Org: `--org` > `QUICKIE_ORG` > `.quickie.json org` > the token's org (from `GET /v1/me`).
- Project: `-p/--project` > `QUICKIE_PROJECT` > `.quickie.json project` > error exit 2.
- Environment: `-e/--env` > `QUICKIE_ENV` > `.quickie.json environment` > error exit 2. `-e` always means environment; file output is `-o/--out`.

### D3. Commands
| command | behaviour |
|---|---|
| `login [--api URL]` | Reads the token from stdin if not a TTY, else hidden prompt (hint: create one on the dashboard Tokens page). Validates with `GET /v1/me`, stores host entry. |
| `logout [--keep-token]` | Revokes the current token server-side (self-revoke), deletes its cache directory (D6), then deletes the host entry. |
| `whoami [--json]` | Email, org, token name/scope/restriction, API URL, resolved project/env. |
| `init [-p] [-e] [--org] [--force]` | Without `-p`, lists projects and prompts for a number. Writes `.quickie.json` in cwd; refuses to overwrite without `--force`. Verifies project and env exist. |
| `run [-p] [-e] [--preserve-env[=K1,K2]] [--command "<sh>"] [--no-cache] [--refresh] [--no-stale] -- cmd args...` | See D4 and D6. `--no-cache`: no cache read or write. `--refresh`: ignore TTL, must reach the API. `--no-stale`: never use the cache when the API is unreachable. |
| `pull [-p] [-e] [--format dotenv|shell|json] [-o FILE] [--add-gitignore] [--force]` | See D5. Never uses the cache. |
| `ls [-p] [-e] [--reveal] [--json]` | Default: key, version, updated time (no values, uses `GET E/secrets`). `--reveal`: `KEY=value` lines from export. |
| `get KEY` | Raw value to stdout; trailing newline only if stdout is a TTY. Audited as reveal. |
| `set KEY` / `set KEY=VALUE` | No value: hidden prompt if TTY, else all of stdin with one trailing newline stripped. `KEY=VALUE` form works but warns on stderr about shell history and `ps`. Prints `Set KEY (v3) = sk-a...(51)`. |
| `rm KEY [-y]` | Confirms in a TTY unless `-y`. |
| `import FILE [--overwrite]` | Parses with shared `parseDotenv`; without `--overwrite`, keys that already exist are skipped. Prints created/updated/skipped counts. |
| `token create --name N [-p P] [-e E] [--read-only] [--expires-days D]` | Prints the token once to stdout, metadata to stderr. |
| `token ls [--json]`, `token revoke ID` | `revoke` also deletes any local cache directory whose `token-id` is `ID` (D6). |
| `cache clear` | Deletes `<configDir>/cache/` and the keychain item (D6). |

Global: `-h/--help`, `-v/--version`. Diagnostics go to stderr, data to stdout. HTTP: `fetch` with `AbortSignal.timeout(10000)`, one retry on network error for GET only, `User-Agent: quickie-cli/<version>`.
Exit codes: 0 ok; 1 general error; 2 usage or config error; 3 auth error (401/403); 4 network or 5xx with no usable cache entry (non-prod); 5 API unreachable or 5xx for a prod environment (stale cache never used, D6); 127 command not found in `run`; otherwise the child's code. A non-prod `run` served from stale cache returns the child's code and is identified by the stderr `WARNING API unreachable` line.

### D4. `run`
- Gets the flat map through the D6 cache algorithm: a fresh cache entry means zero HTTP requests; otherwise one conditional `GET E/export`. API unreachable: non-prod with no usable entry = exit 4; prod = exit 5 always.
- Child env = `process.env` minus `QUICKIE_TOKEN`, then secrets applied over it (quickie wins). Overridden keys are listed on stderr by name only: `quickie: overriding DATABASE_URL, PORT from shell`. `--preserve-env` keeps all existing vars; `--preserve-env=PORT,FOO` keeps only those.
- If `.quickie.json required` lists keys missing from the export: print names, exit 1. Empty environment: warning, continue.
- Spawn: `spawn(argv[0], argv.slice(1), { stdio: "inherit", env, cwd: process.cwd() })`, no shell. `--command "<string>"` runs `sh -c <string>` instead. Missing `--` and no `--command` = exit 2.
- Signals: SIGINT and SIGQUIT are ignored by the parent (the terminal already delivers them to the child's process group); SIGTERM, SIGHUP, SIGUSR1, SIGUSR2 are forwarded with `child.kill(sig)`. The parent waits for the child to exit.
- Exit code: child's exit code, or `128 + os.constants.signals[signal]` if it was killed by a signal. ENOENT on spawn = 127.
- Child output is not masked (piping would break TTY behaviour). Masking `mask(v)` applies only to quickie's own output: length >= 12 shows the first 4 chars + `...(len)`; shorter shows `****(len)`.

### D5. `pull`
- No `-o`: writes to stdout, but refuses (exit 2) when stdout is a TTY: `refusing to print secrets to a terminal; use -o FILE or pipe`.
- `-o FILE`: if inside a git repo and `git check-ignore -q FILE` fails, exit 1 unless `--add-gitignore` (appends the path to the repo root `.gitignore`). An existing file is replaced only if its first line is the quickie header, or with `--force`. Write path: temp file in the same directory opened with mode 0600, then `rename`.
- Header line (dotenv and shell): `# generated by quickie pull <org>/<project>/<env> - do not commit`.
- Formats (keys sorted):
  - `dotenv`: `KEY="value"` with newline as `\n` and `$` as `\$`. Values containing `"` or `\` are refused with exit 1 naming the key and suggesting `quickie run` or `--format json`.
  - `shell`: `export KEY='value'` with `'` written as `'\''`.
  - `json`: `JSON.stringify(map, null, 2)`.
- Contract test: dotenv output for fixtures containing `$`, newline, `#`, `'`, `=`, spaces and unicode loads through `@next/env` `loadEnvConfig` to exactly the original values.
- **`pull` never reads or writes the D6 cache; it always fetches fresh.** A pulled file outlives any TTL, so it must start from the server's current values.

### D6. Local cache (`apps/cli/src/cache.ts`, `apps/cli/src/keychain.ts`)
**Encrypted cache used only by `run`, on by default where an OS keychain exists, off otherwise.** Reason: repeat runs cost zero requests and API outages are survivable, without ever writing plaintext secrets to disk.
- What: one entry per (apiUrl, token, org, project, env) holding the export flat map plus `{ v: 1, apiUrl, org, project, env, etag, fetchedAt, validatedAt }`. Two tokens never share an entry.
- Layout: `<configDir>/cache/<tokenFp>/<entryId>.qkc`, `configDir` from D1 (macOS and Linux: `~/.config/quickie` unless overridden; Windows when a binary ships: `%LOCALAPPDATA%\quickie\`). `tokenFp = sha256hex("quickie-cache|" + token).slice(0, 32)`; `entryId = sha256hex([apiUrl, org, project, env].join("|")).slice(0, 32)`. `<tokenFp>/token-id` holds the token id in plaintext (written when known from credentials) so `token revoke ID` can find it. Directories 0700, files 0600; anything looser is deleted and recreated.
- Cache key: 32 random bytes (base64), generated on first use, stored as keychain service `quickie-cache`, account `cache-key:<sha256hex(configDir).slice(0, 16)>`. After storing, the CLI reads the key back and uses the stored value, so two racing first runs converge on one key (files sealed by the loser fail AEAD and are handled as corrupt).
  - macOS, `/usr/bin/security`: read `security find-generic-password -s quickie-cache -a <acct> -w`; write by piping `add-generic-password -U -s quickie-cache -a <acct> -w <b64>` to `security -i` on stdin (the key never appears in argv); delete `security delete-generic-password -s quickie-cache -a <acct>`.
  - Linux, `secret-tool` (libsecret; needs a Secret Service such as gnome-keyring or KWallet on the session D-Bus): read `secret-tool lookup service quickie-cache account <acct>`; write `secret-tool store --label "quickie cache key" service quickie-cache account <acct>` with the key on stdin; delete `secret-tool clear service quickie-cache account <acct>`.
  - Windows (no v1 binary): `%LOCALAPPDATA%\quickie\cache.key` sealed with DPAPI CurrentUser via `powershell -NoProfile -NonInteractive` (`[Security.Cryptography.ProtectedData]::Protect/Unprotect`), bytes over stdin/stdout.
  - Each keychain call times out after 2 s. Tool missing, `DBUS_SESSION_BUS_ADDRESS` unset on Linux, locked keychain, timeout or non-zero exit: **the cache is disabled for this run; there is no plaintext or file-key fallback.** The failure touches `<configDir>/cache/.nokeychain`; while it is younger than 1 h the keychain is not probed again (no 2 s stall per run). On each new failed probe the CLI prints `quickie: no OS keychain available; cache and offline use disabled`.
  - Tests: `QUICKIE_TEST_KEYCHAIN_FILE` is honoured only when `NODE_ENV === "test"` and `QUICKIE_RELEASE` is not defined; `build.ts` passes `--define QUICKIE_RELEASE=true`, which removes that branch from release binaries. Under `NODE_ENV=test` without that variable the cache is disabled, so tests never touch the real keychain.
- File format: `"QKC1"` (4 bytes) || nonce (24 random bytes, new on every write) || `xchacha20poly1305(cacheKey, nonce, aad).encrypt(utf8(JSON))` from `@noble/ciphers`. `aad = utf8("quickie-cache/v1|" + [apiUrl, tokenFp, org, project, env].join("|"))`. A file copied into another entry or token directory fails to decrypt.
- Freshness: `ttl` = `QUICKIE_CACHE_TTL` seconds (default 60, range 0-3600). `maxStale` = `QUICKIE_CACHE_MAX_STALE` seconds (default 259200 = 72 h, range 0-604800). Both are measured from `validatedAt`, the last time the server confirmed the entry.
- **Prod rule: an environment is prod when its slug is `prod`, `production` or starts with `prod-`; for prod, `ttl` and `maxStale` are forced to 0 regardless of env vars.** Reason: a client-side slug rule works offline and needs no schema change. Every prod `run` makes one conditional request (304 still saves the payload and decryption), and any network error, timeout or 5xx exits 5 with `quickie: API unreachable (<reason>); refusing to run <org>/<project>/<env> without a live check (prod never uses cached secrets)`. Prod already behaves as if `--no-stale` were set: passing `--no-stale` or `QUICKIE_NO_STALE=1` on prod changes nothing and is not an error. **v1 has no flag or env var to allow stale prod; do not add one.**
- `run` algorithm:
  1. Cache disabled (`--no-cache`, `QUICKIE_NO_CACHE=1`, or no keychain): plain `GET E/export` without `If-None-Match`; nothing read or written.
  2. Entry exists, `now - validatedAt < ttl`, no `--refresh`: use it; zero HTTP requests.
  3. Otherwise `GET E/export` with `If-None-Match: <etag>` if an entry exists (timeout 3 s when a usable entry exists, else 10 s). 304: set `validatedAt = now`, rewrite, use the entry. 200: write a new entry (`etag` from the `ETag` header, `fetchedAt = validatedAt = now`) and use the body.
  4. 401 or 403: delete `<tokenFp>/` entirely, exit 3. 404 (org, project or env gone): delete this entry, exit 1.
  5. Network error, timeout or 5xx: prod -> exit 5 (prod rule above). Non-prod: if an entry exists, `now - validatedAt < maxStale`, and neither `--refresh` nor `--no-stale` (`QUICKIE_NO_STALE=1`) is set, use it and print to stderr `quickie: WARNING API unreachable (<reason>); using cached secrets for <org>/<project>/<env> last verified <3h12m> ago (limit 72h). Pass --no-stale to fail instead.` Otherwise exit 4. Offline use is never silent.
- Invalidation: `logout` deletes `<tokenFp>/` for the current token; `token revoke ID` deletes every `<tokenFp>/` whose `token-id` is `ID`; a successful `set`, `rm` or `import` deletes the matching entry for the same token, org, project and env; `cache clear` deletes everything. Changes made elsewhere (dashboard, other machines, other tokens) are seen at the next revalidation, at most `ttl` late; `--refresh` forces it.
- Integrity: write to `<entryId>.qkc.<pid>.<rand>.tmp` (mode 0600, `fsync`), then `rename`. Writers take `<entryId>.lock` with `open(path, "wx")`; if it is held and younger than 30 s, skip the write (the holder is writing equivalent data); older locks are removed. Readers never lock (rename is atomic). Bad magic, short file, AEAD failure, JSON error, `v !== 1`, or identity fields not matching the request: delete the file, treat it as a miss, continue. Never crash on cache state.
- `get`, `ls --reveal` and `pull` never use the cache.
- Threat model: the cache protects at-rest secrets against disk theft, backups and synced config directories, and against other OS users, because a file is useless without the keychain item and is bound to its identity by AAD. It does not protect against malware running as the same user (it can call `security` or `secret-tool` itself, and can already read the environment of running processes), root, or a compromised keychain. Cache hits and 304s are not audited server-side. A revoked token is dead for prod on the next `run` (prod always revalidates), but can still decrypt dev/staging entries already cached on that machine for up to `ttl` online and `maxStale` (72 h) offline. Acceptable because a same-user attacker already defeats `run` itself, and without a cache developers fall back to plaintext `pull -o .env`.

## E. API surface

Base URL `https://api.<domain>`. JSON bodies. Prefix `/v1`; within v1 only additive changes; a breaking change means `/v2`. Errors: `{ "error": { "code": string, "message": string, "requestId": string, "details"?: [{ "path": string, "message": string }], "retryAfterSeconds"?: number } }`.
Status codes: 200, 201, 204, 304; 400 `validation_failed`; 401 `unauthenticated`; 403 `forbidden` or `user_disabled`; 404 `not_found` (also for cross-org); 409 `conflict`; 412 `precondition_failed`; 429 `rate_limited` (+ `retryAfterSeconds`); 500 `internal` (no stack traces in responses); 503 `kek_unavailable` (locked mode, B5).
Client-only code (never sent by the API): `api_unreachable`, synthesised by `apiFetch` as status 503 on network failure, DNS failure, its 5 s timeout, or a 502/503/504 without our JSON body (C2). The closed union `ErrorCode` lives in `packages/shared/src/types.ts`.
Values in responses: only `E/secrets/:key` (reveal) and `E/export` carry secret values; both send `Cache-Control: private, no-store`. List, matrix, projects, tokens and audit responses never contain values. In the dashboard, a value reaches the browser only as the return of the reveal server action after a click, never in a server-component payload.
Auth: S = web session via proxy, T = API token; scope column lists the policy action.
`E` = `/v1/orgs/:org/projects/:project/envs/:env`.

| method | path | auth | action | request | response |
|---|---|---|---|---|---|
| GET | `/healthz` | none (public) | - | - | 200 `{ok:true,db:true,kek:true,version,uptimeSeconds}`; 503 same shape with a false field. `kek` = the primary canary decrypted on this call. No key ids, key counts or other secret material; the body is identical whatever keys exist. |
| GET, POST | `/api/auth/*` | proxyGate | - | Better Auth | Better Auth |
| GET | `/v1/me` | S, T | - | - | `{user:{id,email,name}, orgs:[{id,slug,name,role}], token:{id,name,scope,projectSlug,envSlug} or null}` |
| GET | `/v1/orgs/:org/projects` | S, T | project.read | - | `{projects:[{id,slug,name,createdAt,updatedAt,envCount,secretCount,missingCount,envs:[{slug,name,position,secretCount,missingCount}]}]}` sorted by `updatedAt` desc (see "Projects list stats") |
| POST | `/v1/orgs/:org/projects` | S, T(write) | project.write | `{slug,name}` | 201 `{project, environments:[dev,staging,prod]}` |
| GET | `/v1/orgs/:org/projects/:project` | S, T | project.read | - | `{project, environments:[{id,slug,name,position,revision}]}` |
| GET | `/v1/orgs/:org/projects/:project/matrix` | S, T | secret.list | - | `{environments:[{slug,name,position,revision}], keys:[{key, cells:{[envSlug]: {version,updatedAt,updatedBy} or null}, missingIn:[envSlug]}], missingByEnv:{[envSlug]: string[]}}`; keys sorted; no values |
| PATCH | `/v1/orgs/:org/projects/:project` | S, T(write) | project.write | `{name}` | `{project}` |
| DELETE | `/v1/orgs/:org/projects/:project` | S, T(write) | project.write | - | 204 (soft) |
| POST | `/v1/orgs/:org/projects/:project/envs` | S, T(write) | env.write | `{slug,name}` | 201 `{environment}` |
| DELETE | `E` | S, T(write) | env.write | `?force=true` | 204, or 409 if it has secrets and no force |
| GET | `E/secrets` | S, T | secret.list | - | `{revision, secrets:[{key,version,updatedAt,updatedBy:{type,id,name}}], missing:[key]}`; `missing` = union-based keys this env lacks (drives the nudge); not audited |
| GET | `E/secrets/:key` | S, T | secret.read | - | `{key,value,version,updatedAt,updatedBy}`; `no-store`; audit `secret.reveal` |
| PUT | `E/secrets/:key` | S, T(write) | secret.write | `{value}`, optional `If-Match: "<version>"` | 201 or 200 `{key,version}`; 412 on version mismatch |
| DELETE | `E/secrets/:key` | S, T(write) | secret.write | - | 204 |
| GET | `E/secrets/:key/versions` | S, T | secret.list | - | `{versions:[{version,deleted,createdAt,createdBy}]}` |
| POST | `E/secrets/:key/restore` | S, T(write) | secret.write | `{version}` | `{key,version}` (new version) |
| POST | `E/secrets/batch` | S, T(write) | secret.write | `{upsert:{K:V}, delete:[K]}` | `{created,updated,deleted,revision}`; one transaction |
| POST | `E/secrets/copy` | S, T(write) | secret.write + secret.read on source | `{fromProject,fromEnv,overwrite}` | `{copied,skipped,revision}` |
| GET | `E/export` | S, T | secret.export | optional `If-None-Match` | 200 flat `{"KEY":"value"}` + `ETag: W/"<envId>:<revision>"`; or 304 (empty body) + same `ETag` |
| GET | `/v1/orgs/:org/tokens` | S, T(write, unrestricted) | token.read | - | `{tokens:[{id,name,displayPrefix,scope,projectSlug,envSlug,expiresAt,lastUsedAt,lastUsedIp,createdAt,revokedAt}]}`; `lastUsedAt`/`lastUsedIp` are written at most once per 60 s per token (C4), so `lastUsedAt` is accurate to one minute |
| POST | `/v1/orgs/:org/tokens` | S, T(write, unrestricted) | token.manage | `{name,scope,project?,env?,expiresInDays?}` | 201 `{token:"qkt_...", meta}` (plaintext shown once) |
| DELETE | `/v1/orgs/:org/tokens/:id` | S, T (self or token.manage) | token.manage | - | 204 |
| GET | `/v1/orgs/:org/audit` | S, T(write, unrestricted) | audit.read | `?group=writes|reveals|auth|tokens&project=<slug>&cursor=<id>&limit=1..100(50)` (all optional) | `{events:[AuditEvent], nextCursor: string or null}` ordered by id desc |

`AuditEvent` (exact JSON): `{ id, at (ISO 8601), actorType: "user"|"token"|"system"|"anonymous", actorName: string or null, actorTokenPrefix: string or null, action: AuditAction, group: "writes"|"reveals"|"auth"|"tokens", projectSlug, environmentSlug, secretKey: string or null, ip, userAgent, requestId: string or null, metadata: object or null }`. Filters use `(org_id, action_group, id DESC)`; `project` matches `project_slug`; cursor = last `id` seen (`id < cursor`).

Projects list stats (2 grouped aggregates on `secrets_stats_idx`, plus the projects and environments rows):
- Q1 per env: `SELECT environment_id, COUNT(*) FROM secrets WHERE org_id = ? GROUP BY environment_id`.
- Q2 per project: `SELECT project_id, COUNT(DISTINCT key) FROM secrets WHERE org_id = ? GROUP BY project_id`.
- `secretCount(project)` = Q2 (union of distinct keys). `envs[].secretCount` = Q1. **Union-based missing: env E is missing key K when K exists in at least one other env of the project and not in E.** Because every key of E is in the union, `envs[].missingCount = secretCount(project) - envs[].secretCount`, and project `missingCount` = sum over envs. `updatedAt` = `projects.secrets_updated_at`. Computed by the server; the UI never derives "behind" from raw counts.
- Matrix and `E/secrets.missing` use the same rule from one query `SELECT environment_id, key, version, updated_at, updated_by_type, updated_by_id, updated_by_name FROM secrets WHERE org_id = ? AND project_id = ?` (prefix of `secrets_stats_idx`; at most 1000 keys x envs rows).

Hot path `GET E/export`:
- Resolve org, project, env and authorize (C6). Compute `etag = W/"<environmentId>:<revision>"`. If `If-None-Match` equals it, return 304 before reading or decrypting any secret.
- Otherwise one query `SELECT * FROM secrets WHERE environment_id = ?`, `openSecret` each, body = flat object with keys sorted.
- Headers: `ETag`, `Cache-Control: private, no-store`, `X-Request-Id`. Audit `secrets.export` on 200 only, metadata `{count}`.
- Writes: every secret write bumps `environments.revision` in the same transaction.
- The `ETag` is the only server-side signal the CLI cache (D6) uses. It costs no extra query: `revision` is on the environment row already loaded in C6 step 7. The 304 check runs after authorization, so a revoked or downgraded token gets 401/403 rather than 304, which is how the cache learns to drop entries. There is no server-side cache switch: a client that sends no `If-None-Match` (`--no-cache`) always gets 200.

## F. Deployment and operations

### F1. Topology
- Dashboard: Next.js on Vercel (Hobby), `https://<proj>.vercel.app` (custom domain optional).
- API: Hetzner CAX11 (ARM, ~EUR 4/month), Ubuntu 24.04. Caddy terminates TLS for `api.<domain>` (fallback `<ip-with-dashes>.sslip.io`) and proxies to `127.0.0.1:8787`. Only the API runs on the VPS.
- Serve-everything variant: Next.js `output: "standalone"` on `127.0.0.1:3000` on the same VPS; Caddy sends `/v1/*` and `/healthz` to 8787 and everything else (including `/api/auth/*`, handled by the Next auth proxy route) to 3000; `QUICKIE_UI_ORIGIN=https://quickie.<domain>`, `QUICKIE_API_URL=http://127.0.0.1:8787`. Same code, no other change.

### F2. VPS layout and service
- Users: `quickie` system user, no login shell. App code `/opt/quickie` (root-owned, read-only to quickie). Data `/var/lib/quickie/quickie.db` (quickie-owned, 0700 dir).
- Credentials `/etc/quickie/` (root, 0700): `master_keys` (keyring), `proxy_secret` (32 random bytes base64), `better_auth_secret` (32 random bytes base64), each 0400.
- `deploy/quickie-api.service`: `User=quickie`, `WorkingDirectory=/opt/quickie`, `ExecStart=/usr/local/bin/bun apps/api/src/index.ts`, `LoadCredential=master_keys:/etc/quickie/master_keys`, `LoadCredential=proxy_secret:/etc/quickie/proxy_secret`, `LoadCredential=better_auth_secret:/etc/quickie/better_auth_secret`, `Environment=PORT=8787 QUICKIE_DB_PATH=/var/lib/quickie/quickie.db QUICKIE_UI_ORIGIN=https://<proj>.vercel.app QUICKIE_SIGNUP=first-user`, `ProtectSystem=strict`, `ReadWritePaths=/var/lib/quickie`, `ProtectHome=true`, `PrivateTmp=true`, `NoNewPrivileges=true`, `Restart=on-failure`.
- `apps/api/src/config.ts` `readSecret(envName, credName)`: `$CREDENTIALS_DIRECTORY/<credName>` > file at `${envName}_FILE` > `${envName}` env (dev only). Missing = exit 1 at boot. Names: `QUICKIE_MASTER_KEYS`/`master_keys`, `QUICKIE_PROXY_SECRET`/`proxy_secret`, `BETTER_AUTH_SECRET`/`better_auth_secret`.
- `Config = { port; dbPath; uiOrigin; signupMode: "first-user" | "open"; masterKeys: Keyring; proxySecret; betterAuthSecret; logLevel: "debug"|"info"|"warn"|"error"; version }`; `loadConfig(env = process.env): Config`.
- Migrations: the API applies pending Drizzle migrations at boot before listening (single process, so code never runs against an old schema). `bun run db:migrate` does the same for dev and tests.
- `deploy/Caddyfile`: site `api.<domain>` with `request_body { max_size 1MB }`, `encode zstd gzip`, `reverse_proxy 127.0.0.1:8787`, `header -Server`.
- `deploy/deploy.sh <ssh-host>`: rsync the repo (excluding `node_modules`, `.git`, `apps/web`, `.env*`) to `/opt/quickie`; on the host: `sqlite3 /var/lib/quickie/quickie.db ".backup /var/lib/quickie/pre-deploy.db"`, `bun install --frozen-lockfile --production`, `systemctl restart quickie-api`, `curl -fsS http://127.0.0.1:8787/healthz`. Rollback: rsync the previous git tag and, if a migration broke data, restore `pre-deploy.db`.
- Host hardening: SSH keys only, `ufw allow 22,80,443`, `unattended-upgrades` on.

### F3. Backups and restore
- Litestream (`deploy/litestream.yml`, systemd `litestream.service`): replicate `/var/lib/quickie/quickie.db` to Cloudflare R2 bucket `quickie-backup`, `retention: 720h`, snapshot every 24h. R2 keys in `/etc/litestream.env` (0600, root) as `LITESTREAM_ACCESS_KEY_ID` and `LITESTREAM_SECRET_ACCESS_KEY`.
- The bucket holds ciphertext plus metadata (emails, key names, hashes). The master keyring is never stored there.
- Restore runbook: (1) provision VPS per F2; (2) `litestream restore -o /var/lib/quickie/quickie.db s3://quickie-backup/quickie.db`; (3) copy `master_keys`, `proxy_secret`, `better_auth_secret` from the password manager to `/etc/quickie/`; (4) `systemctl start quickie-api`; (5) `curl -fsS https://api.<domain>/healthz` shows `"kek":true`; (6) `quickie run -- printenv <KNOWN_KEY>` prints the expected value.

### F4. SQLite now, Postgres later
- SQLite pragmas set in `db/client.ts`: `journal_mode=WAL`, `busy_timeout=5000`, `foreign_keys=ON`, `synchronous=NORMAL`. Exactly one API process.
- Portability rules: no SQLite-only SQL; IDs are text; JSON stored as text; booleans as integers via Drizzle.
- Migration to Postgres when multi-tenant SaaS needs it: (1) copy `schema.ts` to `pg-core` (mechanical type mapping); (2) `drizzle-kit generate` for pg; (3) switch the Better Auth adapter to `provider: "pg"`; (4) one-off `admin export-to-pg` copying every table; (5) optional row-level security on `org_id`. Queries do not change.

### F5. Vercel configuration
- Project root `apps/web`, install command `bun install`, framework Next.js.
- Env vars (Production, marked Sensitive): `QUICKIE_API_URL=https://api.<domain>`, `QUICKIE_PROXY_SECRET=<same as VPS proxy_secret>`. Nothing else: the web app has no DB access and does not hold `BETTER_AUTH_SECRET`.
- CORS: the API sends no CORS headers. No browser can call it cross-origin; the CLI and the Next server are not browsers.

### F6. Observability
- `apps/api/src/log.ts`: JSON lines to stdout (journald): `{ts, level, msg, reqId, ...fields}`. Redacted field names at any depth: `value, values, secrets, token, password, authorization, cookie, set-cookie, x-quickie-proxy-secret`. Request bodies are never logged.
- One access line per request: method, route pattern, status, duration ms, principal kind, userId or tokenId, clientIp, reqId.
- `/healthz`: `select 1` plus a live decrypt of the primary canary; returns `uptimeSeconds` and `version`; 503 if either check fails (including locked mode, B5).
- Down detection: UptimeRobot free monitor on `https://api.<domain>/healthz`, 5-minute interval, email alert.

### F7. quickie's own secrets
- VPS: `master_keys`, `proxy_secret`, `better_auth_secret` via systemd credentials; R2 keys in `/etc/litestream.env`. Vercel: two sensitive env vars.
- All of these live in a password manager, not in quickie itself (quickie cannot hold the secrets it needs to start).
- Rotating `proxy_secret`: update the VPS file and the Vercel env var, restart the API, redeploy Vercel (brief login outage). Rotating `better_auth_secret`: logs everyone out.
- Dev: repo-root `.env.local` (API, admin) and `apps/web/.env.local` (web), both gitignored; `.env.example` files are committed with placeholder values.

## G. Build plan

### G1. Stack
| layer | pick | reason |
|---|---|---|
| Runtime and package manager | Bun (workspaces, `bun:sqlite`, `bun test`, `--compile`) | One tool for everything except the Vercel build |
| API | Hono + `@hono/zod-validator` | Small, typed, in-process `app.request()` tests |
| DB | SQLite + Drizzle + drizzle-kit | See F4 |
| Auth | `better-auth` (Drizzle adapter) | See C1 |
| Crypto | `@noble/ciphers` | Audited, zero deps, XChaCha20-Poly1305 |
| Validation | `zod` in `packages/shared` | Same schemas in API, web and CLI |
| Web | Next.js 16 App Router, Tailwind, shadcn/ui, `better-auth/react` client | Native on Vercel; copied components, no UI kit lock-in |
| CLI | TypeScript, `node:util` `parseArgs`, `node:child_process`, `fetch`; no other deps | Runs under Bun binary and Node alike |
| Lint and format | Biome | One dependency, includes `noRestrictedImports` |
| TS | `strict: true`, `noUncheckedIndexedAccess: true` | Catch missing map entries in env handling |

### G2. Repo layout
```
package.json            workspaces + scripts (below)      biome.json   tsconfig.base.json
.env.example            .gitignore (.env*, !.env.example, data/, dist/)
packages/shared/src/    names.ts schemas.ts types.ts dotenv.ts index.ts
apps/api/src/           index.ts app.ts config.ts ids.ts log.ts admin.ts errors.ts
apps/api/src/db/        schema.ts client.ts migrate.ts
apps/api/src/crypto/    keyring.ts envelope.ts canary.ts
apps/api/src/auth/      better-auth.ts web-session.ts api-token.ts principal.ts policy.ts personal-org.ts
apps/api/src/middleware/ requestId.ts clientIp.ts proxyGate.ts rateLimit.ts resolve.ts
apps/api/src/routes/    health.ts me.ts projects.ts matrix.ts envs.ts secrets.ts export.ts tokens.ts audit.ts
apps/api/src/services/  secrets.ts stats.ts audit.ts tokens.ts
apps/api/drizzle/       generated SQL migrations      apps/api/drizzle.config.ts
apps/api/test/          helpers.ts + *.test.ts (Appendix)
apps/web/               next.config.ts proxy.ts lib/api.ts lib/api-core.ts lib/auth-proxy.ts lib/auth-client.ts actions/*.ts test/*.test.ts
apps/web/app/           login/page.tsx  api/auth/[...all]/route.ts  api/health/route.ts  (app)/layout.tsx  (app)/page.tsx
apps/web/app/(app)/[org]/  page.tsx  tokens/page.tsx  audit/page.tsx  [project]/page.tsx  [project]/[env]/page.tsx
apps/cli/src/           index.ts config.ts http.ts mask.ts spawn.ts cache.ts keychain.ts commands/{login,logout,whoami,init,run,pull,ls,get,set,rm,import,token,cache}.ts
apps/cli/scripts/       build.ts      apps/cli/test/*.test.ts
deploy/                 Caddyfile quickie-api.service litestream.yml litestream.service deploy.sh install.sh
```
Root scripts: `dev:api` = `bun --watch apps/api/src/index.ts`; `dev:web` = `bun run --cwd apps/web dev` (port 3000); `db:generate` = `drizzle-kit generate --config apps/api/drizzle.config.ts`; `db:migrate` = `bun apps/api/src/db/migrate.ts`; `admin` = `bun apps/api/src/admin.ts`; `cli` = `bun apps/cli/src/index.ts`; `test` = `bun test`; `check` = `biome check . && tsc -b`; `build:cli` = `bun apps/cli/scripts/build.ts`.
Factories (for tests): `createDb(path: string)`, `createAuth(db, config)`, `createApp({ db, auth, config }): Hono`. `apps/api/test/helpers.ts` exports `makeTestApp()` (in-memory DB, generated keyring and secrets, migrations applied) and `seedUser(email)` returning `{ userId, orgSlug, cookie, token }`.
Dashboard routes (exactly these seven, matching the designer brief): `/login` (sign-in form via `authClient.signIn.email`; renders `user_disabled` and rate-limit countdown in place, never redirects on cookie presence); `/` redirects to the first org; `/[org]` projects list with stats (project `missingCount`, per-env counts, "Updated" = `updatedAt`); **`/[org]/[project]` comparison matrix overview** (keys x environments, `v<version>` per cell, missing cells flagged, from the matrix endpoint); **`/[org]/[project]/[env]` secrets workspace** (add, edit, delete, reveal one value, paste .env import, copy from another project/env, missing-keys nudge from `missing`); `/[org]/tokens` create (plaintext shown once), list with `lastUsedAt`/`lastUsedIp`, revoke; `/[org]/audit` events with group and project filters and cursor paging. Change password is a dialog in the shell's account menu (no route). The `(app)` layout hosts the health banner (C2 item 3). Mutations are server actions in `apps/web/actions/` calling `apiFetch`.
Version history UI (v1): a sheet from each row in the secrets workspace lists versions (metadata only, newest 10, never values); "Restore vN" opens a confirm dialog and only the confirm calls `E/secrets/:key/restore`.

### G3. Milestones
Every milestone ends with `bun run check` (no errors) and `bun test` (`0 fail`). Dev setup used by every milestone: `bun install`; `bun run admin gen-key --id k1` and put the output in `.env.local` as `QUICKIE_MASTER_KEYS=<line>`, plus `QUICKIE_PROXY_SECRET=dev-proxy-secret`, `BETTER_AUTH_SECRET=<32 random bytes base64>`, `QUICKIE_UI_ORIGIN=http://localhost:3000`, `QUICKIE_DB_PATH=./data/quickie.db`; `apps/web/.env.local` gets `QUICKIE_API_URL=http://localhost:8787` and `QUICKIE_PROXY_SECRET=dev-proxy-secret`.

M0 - Walking skeleton with login
- Build: workspace, shared `names.ts`, full schema B1-B2 and first migration, crypto B5 with canary and locked mode, config, log, requestId, clientIp, proxyGate, `authenticate` (both paths), `/healthz` (full shape with `uptimeSeconds`), `/api/auth/*`, `GET /v1/me`, `GET E/export`, `ensurePersonalOrg`, signup hooks. Admin: `gen-key`, `create-user`, `create-project --org --slug`, `set-secret --org --project --env KEY` (value from stdin), `create-token --email --name [--project --env --read-only]`. Web: auth proxy route (`lib/auth-proxy.ts`), `lib/api-core.ts` + `lib/api.ts` with `api_unreachable`, `app/api/health/route.ts`, `/login`, `proxy.ts`, `/` showing email and org from `/v1/me`. CLI: `login`, `run`.
- Verify: `bun test apps/api/test/crypto.test.ts apps/api/test/health.test.ts apps/api/test/proxy-gate.test.ts apps/api/test/signup.test.ts apps/api/test/e2e-run.test.ts apps/web/test/api-core.test.ts` -> `0 fail`. `e2e-run` boots the API with `Bun.serve({ port: 0 })`, seeds a user, project `demo`, secret `HELLO=world`, token, then spawns `bun apps/cli/src/index.ts run -p demo -e dev -- bun -e "process.stdout.write(process.env.HELLO)"` with `QUICKIE_API_URL`, `QUICKIE_TOKEN`, `QUICKIE_CONFIG_DIR=<tmp>` and expects stdout `world`, exit 0.
- Manual verify: `bun run dev:api` and `bun run dev:web`; `bun run admin create-user --email me@example.com --name Me`; `curl -s localhost:8787/healthz` -> `{"ok":true,"db":true,"kek":true,"version":...,"uptimeSeconds":...}`; `curl -s localhost:3000/api/health` -> `{"status":"ok","latencyMs":...,"version":...}`; `curl -s -o /dev/null -w '%{http_code}' -X POST localhost:8787/api/auth/sign-in/email` -> `404`; sign in at `http://localhost:3000/login` -> `/` shows the email and the personal org.

M1 - Auth hardening and policy
- Build: sign-out button; `admin disable-user`, `admin set-password`; `session.create.before` disabled check and `user_disabled` rendering on `/login`; change-password dialog; `hooks.after` auth audit rows; Better Auth rate rules and own limiter (C7) with `normalizeAuthResponse` and `Retry-After`/`X-Retry-After` passthrough in the auth proxy and `apiFetch`; `policy.ts` full action table; `resolve.ts` org/project/env resolution with cross-org 404; log redaction; `noRestrictedImports` rule.
- Verify: `bun test apps/api/test/auth-paths.test.ts apps/api/test/disabled-signin.test.ts apps/api/test/policy.test.ts apps/api/test/rate-limit.test.ts apps/api/test/logging.test.ts apps/api/test/authz-matrix.test.ts apps/web/test/auth-proxy.test.ts` -> `0 fail`. Manual: `bun run admin disable-user --email me@example.com`, sign in at `/login` -> "This account is disabled" shown, URL stays `/login`, no redirect. Negative lint check: add `import "better-auth"` to `apps/api/src/routes/me.ts`, `bunx biome check apps/api` -> error `noRestrictedImports`; revert.

M2 - Projects, environments, secrets (API and dashboard)
- Build: all project, env and secret routes in E including versions, restore, batch, copy; revision bump; `projects.secrets_updated_at` bump; actor snapshot columns; projects list stats (Q1/Q2, `secrets_stats_idx`); matrix endpoint and `E/secrets.missing` (union rule); ETag 304; version retention; audit writes with snapshots; dashboard shell with health banner polling; pages `/[org]`, `/[org]/[project]` (matrix), `/[org]/[project]/[env]` with paste import, copy-from and missing-keys nudge.
- Verify: `bun test apps/api/test/secrets.test.ts apps/api/test/export.test.ts apps/api/test/projects-stats.test.ts packages/shared` -> `0 fail`; `authz-matrix` still passes and now covers the new routes. Manual: create project `demo`, add 3 secrets, paste a 5-line .env, reveal one value, delete one, all reflected after reload.

M3 - Full CLI
- Build: `logout whoami init pull ls get set rm import cache clear`, precedence D2, `--preserve-env`, `required`, signal handling, exit codes, shared `dotenv.ts` (`parseDotenv`, `serializeDotenv`, `serializeShell`), the D6 cache (`cache.ts`, `keychain.ts`, `--no-cache`, `--refresh`, `--no-stale`, invalidation on `logout`, `set`, `rm`, `import`, 401/403/404).
- Verify: `bun test apps/cli packages/shared` -> `0 fail`.
- Cache verify: `bun test apps/cli/test/cache.test.ts apps/cli/test/cache-run.test.ts` -> `0 fail`. `cache-run` uses `QUICKIE_TEST_KEYCHAIN_FILE` and a `Bun.serve({ port: 0 })` API whose `fetch` wrapper counts requests to `/envs/:env/export` and records their status. Assertions: two consecutive `run`s -> counter `1`; with `QUICKIE_CACHE_TTL=0` the second run -> counter `2`, last status `304`, stdout `world`; after `server.stop(true)` with `QUICKIE_CACHE_TTL=0` -> stderr matches `/WARNING API unreachable/`, stdout `world`, exit 0; same with `QUICKIE_CACHE_MAX_STALE=0` -> exit 4; with a fresh `prod` entry and the server stopped -> exit 5, no child started, and `--no-stale` on prod also gives exit 5 (not a usage error).
- Cache manual check (macOS): run `bun run cli run -p demo -e dev -- printenv HELLO` twice -> `world` both times; `security find-generic-password -s quickie-cache` -> item found; `ls -l ~/.config/quickie/cache/*/` -> files `-rw-------`; `grep -rl world ~/.config/quickie/cache; echo $?` -> `1` (no plaintext). Manual: `mkdir -p /tmp/qk && cd /tmp/qk && git init -q && bun <repo>/apps/cli/src/index.ts pull -p demo -e dev -o .env.local; echo $?` -> stderr says the file is not gitignored, prints `1`; rerun with `--add-gitignore` -> exit 0, `stat -f %Lp .env.local` -> `600`.

M4 - Tokens and audit
- Build: token routes (list includes `lastUsedAt`, `lastUsedIp`), audit route with the exact `AuditEvent` shape and `group`/`project`/cursor filters, `/[org]/tokens` and `/[org]/audit` pages, CLI `token create|ls|revoke`, self-revoke on `logout`, `last_used_at`/`last_used_ip` 60 s throttle.
- Verify: `bun test apps/api/test/tokens.test.ts apps/api/test/audit.test.ts apps/cli/test/token.test.ts` -> `0 fail`. Manual: create a read-only `prod` token in the dashboard, `QUICKIE_TOKEN=<it> bun run cli set FOO -p demo -e prod <<< x; echo $?` -> `3`; audit page shows `secrets.export` after a `run`.

M5 - Key rotation and admin ops
- Build: `admin rotate-kek`, `admin purge-user`, `admin purge-project`, multi-key keyring boot check.
- Verify: `bun test apps/api/test/rotation.test.ts` -> `0 fail` (seed with k1, add k2 as primary, rotate, assert zero rows with `kek_id='k1'`, every secret decrypts, then a keyring with only k2 boots with `kek:true`, and a keyring with only a wrong key boots in locked mode).

M6 - Release artifacts (agent-completable, no server needed)
- Build: `deploy/*` files per F2-F3; `apps/cli/scripts/build.ts` (passes `--define QUICKIE_RELEASE=true`, D6) producing `dist/quickie-darwin-arm64`, `dist/quickie-darwin-x64`, `dist/quickie-linux-x64`, `dist/quickie-linux-arm64` via `bun build --compile --target=bun-<os>-<arch>`; `deploy/install.sh` downloads `https://github.com/$REPO/releases/latest/download/quickie-<os>-<arch>` to `~/.local/bin/quickie` (`REPO` written into the script by `build.ts` from `git remote get-url origin`).
- Verify: `bun run build:cli && ls dist` -> the 4 files; `./dist/quickie-darwin-arm64 --version` -> version string; `bash -n deploy/deploy.sh deploy/install.sh` -> no output, exit 0; `caddy validate --config deploy/Caddyfile --adapter caddyfile` (if caddy installed) -> `Valid configuration`.

M7 - Go live (operator-run, needs the VPS, DNS and Vercel account)
- Steps: provision VPS (F2); create `/etc/quickie/*` from `gen-key` and `openssl rand -base64 32`; install Bun, Caddy, Litestream; `deploy/deploy.sh <host>`; on host `bun run admin create-user`; set Vercel env vars and deploy `apps/web`; add UptimeRobot monitor; upload CLI binaries with `gh release create v0.1.0 dist/*`.
- Verify: `curl -fsS https://api.<domain>/healthz` -> `{"ok":true,"db":true,"kek":true,...}`; dashboard sign-in works on the vercel.app URL; on a second machine `curl -fsSL <install.sh url> | sh && quickie login && quickie run -p demo -e dev -- printenv HELLO` -> `world`; restore drill F3 on a throwaway VPS ends with `kek:true` and the same `printenv` result.

## H. Risks and open questions

### H1. Top risks
1. Master key loss = every secret lost. Mitigation: boot canary prevents writing under a wrong key; two offline copies; M7 restore drill proves the backup and key together. No rollback exists for this one.
2. CLI token and injected-secret exposure. Facts: environment variables of a process are readable by the same user and root (Linux `/proc/<pid>/environ` is 0400 with a ptrace check; macOS `ps eww` shows env only for your own processes), not by other users; argv is visible to all users. Mitigation: no secrets or tokens in argv (no `--token`, warning on `set KEY=VALUE`), credentials file 0600 and refused if looser, `QUICKIE_TOKEN` stripped from child env, read-only env-restricted tokens for servers, self-revoke on logout. Residual: a revoked token can still decrypt dev/staging cache entries on a machine where it was used, for up to `ttl` online and 72 h offline; prod is never exposed this way (D6 prod rule).
3. `.env` pull footguns: committing the file, `$` expansion by `@next/env`, `NEXT_PUBLIC_*` values compiled into client bundles. Mitigation: gitignore check and 0600 temp-and-rename write (D5), `\$` escaping with the `@next/env` contract test, unsafe values refused, docs and `run` recommended over `pull`.
4. VPS is a single point of failure. Mitigation: the D6 cache keeps dev/staging `run` working for up to 72 h after the last successful check (with a printed warning); prod `run` fails closed with exit 5 by design; UptimeRobot alert, Litestream restore runbook (~10 minutes); machines with no cache entry or no keychain still fail closed (exit 4).
5. Auth proxy misconfiguration: missing `origin` forwarding or dropped `Set-Cookie` breaks login; a leaked `QUICKIE_PROXY_SECRET` reopens direct access to `/api/auth/*`. Mitigation: `proxy-gate` and `auth-paths` tests, password-only login limited to 5/min per IP, proxy secret rotation procedure in F7, TOTP as the first post-v1 feature.
6. No usable OS keychain (headless Linux without a Secret Service, SSH sessions with a locked macOS keychain, CI): there is no cache and no offline fallback on those machines, and a hung keychain prompt could stall every run. Mitigation: the cache is disabled rather than downgraded to plaintext, a notice is printed when the probe fails, the 2 s probe timeout plus the 1 h `.nokeychain` back-off bound the stall, and `run` still works online on those machines.
7. No self-serve password reset: a forgotten password needs SSH to the VPS (`admin set-password`). Fine for one operator; a self-serve or paid product must ship email-based reset (Better Auth `sendResetPassword` plus an email provider) before launch.

### H2. Open questions (defaults are already applied in this plan; answer only to override)
1. API domain: default is `<ip-with-dashes>.sslip.io` until you point `api.<your-domain>` at the VPS.
2. GitHub repo path and binary name for releases: default binary `quickie`, repo read from `git remote get-url origin`.
3. Secrets shared across projects: default is copy (`E/secrets/copy`); live linking is post-v1.
4. GitHub sign-in in v1: default no; adding it later is one Better Auth `socialProviders.github` block plus a callback URL on the Vercel origin.

## Appendix: required automated tests

| test file | what it asserts | milestone |
|---|---|---|
| `apps/api/test/crypto.test.ts` | seal/open round trip; changing each AAD field (org, project, env, secretId, key, version) fails; swapped `wrapped_dek` between rows fails; wrong KEK fails; tampered ciphertext byte fails; canary mismatch puts the app in locked mode; `parseKeyring` rejects bad input | M0 |
| `apps/api/test/health.test.ts` | `/healthz` needs no auth and returns `{ok,db,kek,version,uptimeSeconds}`; with a wrong master key -> 503, `kek:false`, and `/v1/me` and `/api/auth/*` -> 503 `kek_unavailable`; body has no key ids or counts and is byte-identical in shape for 1 vs 2 keyring keys | M0 |
| `apps/web/test/api-core.test.ts` | `createApiFetch` synthesises `api_unreachable` (status 503) on connection refused, on timeout (`timeoutMs: 50` against a server that never answers), and on a bare 502; passes through `{code, requestId}`; maps 429 to `retryAfterSeconds` from the body, else from `Retry-After`; always sends `cache: "no-store"` | M0 |
| `apps/api/test/proxy-gate.test.ts` | `/api/auth/sign-in/email` without or with wrong proxy secret -> 404; with it -> reaches Better Auth; spoofed `x-quickie-client-ip` without secret is ignored | M0 |
| `apps/api/test/signup.test.ts` | first-user mode: first sign-up succeeds and creates personal org + owner membership; second sign-up -> rejected `signup_closed`; open mode allows it; `ensurePersonalOrg` idempotent | M0 |
| `apps/api/test/e2e-run.test.ts` | CLI `run` against a live in-process API injects `HELLO=world` (M0 verify) | M0 |
| `apps/api/test/auth-paths.test.ts` | invalid bearer + valid session cookie -> 401 (no fallback); valid session without proxy secret -> 401; disabled user rejected on session path and token path; revoked and expired tokens -> 401; `last_used_at` updated at most once per 60 s | M1 |
| `apps/api/test/disabled-signin.test.ts` | disabled user with correct password -> 403 `{error:{code:"user_disabled"}}`, no `Set-Cookie`, no `session` row, `auth.login_disabled` audit row; wrong password for a disabled user -> generic 401 (no leak); `admin set-password` lets an enabled user sign in with the new password and deletes old sessions | M1 |
| `apps/web/test/auth-proxy.test.ts` | `forwardAuth` against a stub upstream: `Retry-After`, `X-Retry-After`, every `Set-Cookie` and `location` survive; incoming `x-quickie-*` headers are dropped and the proxy secret added; response has `Cache-Control: no-store` | M1 |
| `apps/api/test/policy.test.ts` | role x scope x action table from C5, including restriction 404s and no privilege escalation on token creation | M1 |
| `apps/api/test/authz-matrix.test.ts` | iterates `app.routes`; every route except `/healthz` and `/api/auth/*` returns 401 with no auth, and 404 for an org-A principal on org-B resources; new routes are covered automatically | M1 (extends through M4) |
| `apps/api/test/rate-limit.test.ts` | 6th sign-in in 60 s from one IP -> 429 with `Retry-After`, `X-Retry-After` and body `code:"rate_limited"` + `retryAfterSeconds`; 31st failed token auth in 60 s -> 429; limits keyed by trusted client IP | M1 |
| `apps/api/test/logging.test.ts` | captured logs during set, reveal, export, login and token create contain no plaintext value, token, password or cookie | M1 |
| `apps/api/test/secrets.test.ts` | create/update bumps version and revision; `If-Match` mismatch -> 412; key and value validation; delete keeps a version; retention keeps 10; restore creates a new version with the old value; batch is atomic; copy re-encrypts and decrypts under target context | M2 |
| `apps/api/test/export.test.ts` | flat map body; ETag equals `W/"<envId>:<revision>"`; matching `If-None-Match` -> 304 without decrypt (spy on `openSecret`); `Cache-Control: private, no-store`; audit row on 200 only | M2 |
| `apps/api/test/projects-stats.test.ts` | fixture dev={A,B,C}, staging={A,B,D}, prod={A}: project `secretCount` 4, `envCount` 3, env `missingCount` 1/1/3 (staging has the same count as dev but is still missing C), project `missingCount` 5; matrix cells carry `version` and `updatedAt`, `missingIn` and `missingByEnv` match; `E/secrets.missing` for staging = `["C"]`; each of create, update, delete, batch, restore, copy bumps `secrets_updated_at` and re-sorts the list, rename does not; `updatedBy` = `{type,id,name}` and still renders after the token is revoked and the user disabled; no response from list, matrix or projects contains any fixture value | M2 |
| `packages/shared/test/names.test.ts` | key regex accepts/rejects table; `QUICKIE_` prefix rejected; slug regex | M2 |
| `packages/shared/test/dotenv.test.ts` | parse/serialize round trip; `@next/env` `loadEnvConfig` contract for `$`, newline, `#`, `'`, `=`, spaces, unicode; values with `"` or `\` refused | M3 |
| `apps/cli/test/precedence.test.ts` | flag > env var > `.quickie.json` > token org for api, org, project, env; missing project -> exit 2 | M3 |
| `apps/cli/test/run.test.ts` | quickie value overrides shell value and stderr lists the key name only; `--preserve-env` and `--preserve-env=K`; `QUICKIE_TOKEN` absent in child; `required` missing -> exit 1; child `exit 42` -> 42; SIGTERM to quickie reaches child and exit is 143; unknown command -> 127; API down with `--no-cache` -> 4 | M3 |
| `apps/cli/test/cache.test.ts` | seal/open round trip; file moved to another entry or token directory -> AEAD failure, treated as miss and deleted; truncated, bad-magic, garbage and `v: 2` files -> deleted, miss, no throw; looser file mode -> deleted; lock held -> write skipped, stale lock (> 30 s) removed; keychain failure -> cache disabled, no file written, notice printed, `.nokeychain` back-off honoured | M3 |
| `apps/cli/test/cache-run.test.ts` | second `run` within TTL makes zero export requests (server counter); TTL expiry sends `If-None-Match` and a 304 refreshes `validatedAt`; offline inside `maxStale` prints the warning and injects secrets; offline beyond `maxStale`, or with `--no-stale` or `--refresh` -> exit 4; server stopped with a fresh, valid cache entry: `-e prod` -> exit 5 and no child process, `-e dev` -> exit 0 with secrets injected; `-e prod --no-stale` -> exit 5, not 2; prod within TTL still makes one request (counter); 401 deletes the token's cache directory and exits 3; 404 deletes the entry; `--no-cache` sends no `If-None-Match` and leaves the cache directory untouched; `set`/`rm`/`import` and `logout` invalidate | M3 |
| `apps/cli/test/pull.test.ts` | non-ignored target refused (exit 1); `--add-gitignore` appends; file mode 0600; foreign file not overwritten without `--force`; shell and json formats | M3 |
| `apps/api/test/tokens.test.ts` | read token PUT -> 403; project-restricted token on other project -> 404; env-restricted token on other env -> 404; restricted token cannot create projects or tokens; token cannot mint broader scope; self-revoke allowed; revoked -> 401; list includes `lastUsedAt` and `lastUsedIp`, and two uses within 60 s cause one DB write | M4 |
| `apps/api/test/audit.test.ts` | each write, reveal, copy, export, login and token event writes one row with the right `group`; listing keys writes none; every `AuditAction` maps to exactly one group; `?group=` returns only that group for each of the four, combined with `project`; event JSON has exactly the `AuditEvent` keys; `actorName`/`actorTokenPrefix` survive token revoke; no fixture value appears in any row or metadata; cursor pagination; cross-org read -> 404 | M4 |
| `apps/cli/test/token.test.ts` | `token create` prints token only on stdout; `logout` revokes server-side and removes the host entry; `token revoke ID` deletes the cache directory whose `token-id` is `ID` | M4 |
| `apps/api/test/rotation.test.ts` | rotate-kek re-wraps all secrets and versions; zero rows on old kek; all decrypt; boot with only new key succeeds; boot with a wrong key -> locked mode (`kek:false`, 503 elsewhere) | M5 |

Manual only: dashboard visuals and flows, Vercel deploy, VPS provisioning, restore drill (M7).
