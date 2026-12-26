# hush architecture

How hush is built. This document describes what the code does. To use hush from your own apps, see [INTEGRATION.md](INTEGRATION.md).

## 1. Components

| component | path | runtime | role |
|---|---|---|---|
| web | `apps/web` | Next.js 16, any Node host (the hosted copy uses Vercel, `web.Dockerfile` runs it elsewhere) | Dashboard. Holds no DB access and no `BETTER_AUTH_SECRET`. All API calls happen server-side. |
| API | `apps/api` | Bun + Hono, one process, `Dockerfile` in the root | Better Auth, `/v1/*`, SQLite (WAL), envelope crypto. Binds `127.0.0.1:${PORT:-8787}`; the image sets `HUSH_HOST=0.0.0.0`. |
| CLI | `apps/cli` | Node 20+ when installed, Bun from a checkout | `login`, `run`, `pull`, CRUD, tokens, encrypted local cache. |
| shared | `packages/shared` | imported by all three | zod schemas, response types, `ErrorCode`, `AuditAction`, name rules and limits, dotenv parse/serialize. |

```
 browser ──https──> dashboard origin (apps/web)
                     ├─ /api/auth/*        lib/auth-proxy.ts forwardAuth ─┐
                     ├─ server components   lib/api.ts apiFetch ──────────┤  + X-Hush-Proxy-Secret
                     └─ /api/health        GET /healthz ──────────────────┤  + X-Hush-Client-IP
                                                                         │  + hush.* cookies only
 CLI (apps/cli) ──https, Authorization: Bearer hush_…──────────────────────┤
                                                                         ▼
                                     [TLS: your host or reverse proxy]
                                                                         │
                                                       API 127.0.0.1:8787 (apps/api)
                                                        ├─ /healthz           public
                                                        ├─ /api/auth/*        proxyGate -> Better Auth
                                                        ├─ /v1/*              session or token
                                                        ├─ SQLite WAL file
                                                        └─ Google Cloud KMS (master key)
```

## 2. Request flows

Middleware order on every API request (`apps/api/src/app.ts`): `requestId` (reuses `X-Request-Id` if it is a UUID, echoes it) -> `clientIp` -> access log -> `/healthz` -> locked-mode gate (503 `kek_unavailable` for everything after this point) -> route.

Client IP (`middleware/clientIp.ts`): if `X-Hush-Proxy-Secret` matches (constant-time), the request is "proxy-trusted" and `X-Hush-Client-IP` is used. Else, if the socket peer is loopback, the rightmost `X-Forwarded-For` entry. Else, with a socket peer in the edge's range, `X-Real-IP` if it is a valid IP. The range is `HUSH_PROXY_RANGE`, or `100.64.0.0/10` on Railway (`RAILWAY_ENVIRONMENT_ID` set). Else the socket address. Every IP-keyed rate limit uses this value.

Browser to dashboard data:
1. Browser hits the dashboard origin. `apps/web/proxy.ts` only checks that a `hush` session cookie exists and redirects to `/login` if not. Real checks happen on the API.
2. Server code calls `apiFetch` (`lib/api.ts` over `lib/api-core.ts`): `${HUSH_API_URL}/v1/...`, `cache: "no-store"`, 8 s timeout, forwarding only cookies named `hush.*` / `__Secure-hush.*`, the proxy secret, the first `X-Forwarded-For` entry as client IP, and a request id.
3. Network error, timeout, or a 502/503/504 without the API's JSON error body becomes `ApiError { status: 503, code: "api_unreachable" }`. The shell polls `/api/health` and shows a banner.

Sign-in (auth proxy, `lib/auth-proxy.ts`): forwards method, body, query and `cookie`, `origin`, `content-type`, `user-agent`, `accept`. Drops incoming `x-hush-*`, adds the proxy secret and client IP. `redirect: "manual"`, 10 s timeout. Copies every `Set-Cookie`, `location`, `retry-after`, `x-retry-after` back with `Cache-Control: no-store`. On the API, `proxyGate` returns 404 for `/api/auth/*` without a valid proxy secret, so signing in directly against the API is impossible.

Session auth on `/v1/*` (`auth/web-session.ts`): considered only when the request is proxy-trusted. Calls Better Auth `getSession`, rejects users with `disabled_at`, repairs a missing personal org.

CLI auth on `/v1/*` (`auth/principal.ts`, `auth/api-token.ts`): if an `Authorization` header is present, only the token path runs. A bad or unknown token is 401 and never falls back to a cookie. No header and no valid session: 401 `unauthenticated`.

## 3. Data model

Schema: `apps/api/src/db/schema.ts`. IDs are UUIDv7 text. Timestamps are epoch ms. Every tenant table carries `org_id`.

| table | key columns | relationships | notes |
|---|---|---|---|
| `users` | `email` unique, `disabled_at`, `two_factor_enabled` | | Better Auth user model (`modelName: "users"`). |
| `session` | `token` unique, `expires_at`, `ip_address` | `user_id` -> users, cascade | Better Auth sessions. Revoke = delete row. |
| `account` | `provider_id`, `password` | `user_id` -> users, cascade | `credential` row holds the scrypt password hash. A `github` row links a GitHub account; its OAuth tokens are never stored. |
| `passkey` | `credential_id` unique, `public_key`, `counter`, `last_used_at` | `user_id` -> users, cascade | Public keys only. Up to 20 per user. |
| `two_factor` | `secret`, `backup_codes`, `verified` | `user_id` -> users, cascade | Authenticator key and backup codes, both encrypted with `BETTER_AUTH_SECRET`. |
| `verification` | `identifier`, `value` | | Better Auth. Emailed codes (hashed), sign-in challenges, trusted devices and OAuth state. |
| `orgs` | `slug` unique, `plan`, `deleted_at` | | One personal org per user, created on signup. |
| `org_members` | PK (`org_id`, `user_id`), `role` | orgs, users, cascade | Role: owner, admin, member, viewer. |
| `project_members` | PK (`project_id`, `user_id`) | | Seam, unused in v1. |
| `projects` | unique (`org_id`, `slug`) where not deleted | `org_id` -> orgs | `secrets_updated_at` bumped by every secret write; `updated_at` only on rename. Soft delete. |
| `environments` | unique (`project_id`, `slug`), `revision` | `project_id` -> projects, cascade | `revision` +1 in the same transaction as any secret write; drives the export ETag. |
| `secrets` | unique (`environment_id`, `key`), `version`, `kek_id` | `environment_id` -> environments, cascade | One live row per key. Covering index `secrets_stats_idx (org_id, project_id, environment_id, key)`. |
| `secret_links` | unique (`environment_id`, `key`), `source_secret_id` | environment, cascade; source secret | A key that takes its value from a shared key. Nothing is copied. |
| `key_requests` | `secret_hash` unique, `keys`, `status`, `expires_at` | org, project, environment, user, cascade | A link that asks for keys. Only a hash of its secret is kept. |
| `audit_shared_keys` | `audit_id`, `source_secret_id`, `version` | audit row, cascade | Which shared keys a reveal or export held, for "Last read". |
| `secret_versions` | (`environment_id`, `key`, `version`), `deleted` | `environment_id` cascade; `secret_id` has no FK | Old row copied here before every update or delete; 10 newest kept per (env, key). |
| `api_tokens` | `token_hash` unique, `display_prefix`, `scope` | org, user, optional project and environment, all cascade | `last_used_at`/`last_used_ip` written at most once per 60 s. |
| `token_networks` | PK (`token_id`, `network`) | token cascade | Networks a token was used from, for alerts. |
| `audit_log` | (`org_id`, `id` desc), (`org_id`, `action_group`, `id` desc) | none (snapshots) | `org_id` is `"-"` when unknown (failed token auth, unknown login email). Triggers abort `UPDATE`, and `DELETE` while the row's org still exists; someone who can alter the database file can still drop them. |
| `environment_keys` | `id` pk, `environment_id` unique | `environment_id` cascade | One key per environment, locked by the master key and by the recovery key. Deleting the environment deletes it. |
| `vercel_connections` | `org_id` unique, `installation_id` unique, `team_id`, `add_new`, `broken_at` | `org_id` cascade; `user_id` set null | One Vercel team per org. No Vercel token is stored. |
| `vercel_links` | `project_id` pk, unique (`connection_id`, `vercel_project_id`) | project, connection, cascade | Deleted when the hush project is. |
| `vercel_targets` | PK (`project_id`, `target`), `synced_revision`, `error`, `next_attempt_at` | link, environment, cascade | Up to date when `synced_revision` equals the environment's `revision`. |
| `vercel_vars` | PK (`project_id`, `target`, `key`), `version` | target, cascade | What hush put in Vercel. Only these are removed there. |
| `kek_canary` | `kek_id` pk | | One encrypted canary per master key. |

Ciphertext vs plaintext:
- Ciphertext: `secrets.ciphertext`, `secrets.wrapped_dek`, the same two columns in `secret_versions`, `kek_canary.ciphertext`.
- Plaintext: everything else, including key names, slugs, emails, audit metadata, token sha256 hashes, scrypt password hashes and Better Auth session rows. A DB copy without the keyring leaks structure and metadata, not values.

Snapshot columns (written once, never joined for display):
- `secrets.created_by_*` / `updated_by_*` and `secret_versions.created_by_*`: actor type, id and name (user email, token name, or `admin`).
- `audit_log.actor_name`, `actor_token_prefix`, `project_slug`, `environment_slug`, `secret_key`, `target`.
- Why: display has to survive a disabled user, a revoked token, or a deleted project, and hot lists must not join.
- `secret_versions.secret_id` has no FK so history survives the delete of the live row. A recreated key gets a version above every historical one (`nextVersionForCreate`).

## 4. Crypto

Code: `apps/api/src/crypto/`, cipher XChaCha20-Poly1305 from `@noble/ciphers`, 24-byte random nonces. Three keys, each locked by the next:

| key | where | what it locks |
|---|---|---|
| data key | `secrets.wrapped_dek`, 32 random bytes, new for every version | one value |
| environment key | `environment_keys.wrapped_key`, one per environment, made on the first write | the data keys of that environment |
| master key | Google Cloud KMS in production; `HUSH_MASTER_KEYS` for development and self-hosting | the environment keys |

One call to KMS unlocks an environment key, so a full export costs the same as one reveal. `vault.read(ref, fn)` and `vault.write(ref, fn)` (`crypto/vault.ts`) are the only way to get a key: it exists while `fn` runs and is then overwritten. `fn` is database work. Copying is the one case that opens a second environment inside it, before its transaction starts, so no transaction waits on the network.

| field | content |
|---|---|
| AAD | `hush/v1\|<orgId>\|<projectId>\|<environmentId>\|<secretId>\|<key>\|<version>` (UTF-8) |
| `ciphertext` | `nonce(24) \|\| XChaCha20-Poly1305(data key, nonce, AAD).encrypt(value)` |
| `wrapped_dek` | `nonce(24) \|\| XChaCha20-Poly1305(environment key, nonce, AAD \|\| "\|dek\|<kek_id>").encrypt(data key)` |
| `kek_id`, `enc_alg` | `environment_keys.id`, `1` |
| `environment_keys.wrapped_key` | the environment key locked by the master key `master_key_id`, AAD `hush/v1\|env-key\|<orgId>\|<environmentId>\|<id>` |
| `environment_keys.recovery_wrapped_key` | the same key locked by the public recovery key (X25519, HKDF-SHA256, XChaCha20-Poly1305), same AAD |

Effect: a row moved to another org, project, env, key, secret id or version fails to decrypt, and so does an environment key moved to another environment. `openSecret` throws a detail-free `DecryptError`.

KMS (`crypto/kms.ts`): REST `encrypt` and `decrypt` with a token the service account signs itself, 5 s timeout, two retries. The account may only encrypt and decrypt with this one key. If KMS refuses or can't be reached, opening and saving values answer 503 `kek_unavailable`; everything else works.

Local keyring (`HUSH_MASTER_KEYS`): one `<id>:<base64 32 bytes>` per line, `id` matching `^[a-z0-9]{1,16}$`. Blank lines and `#` lines ignored. Without KMS the first line locks everything new. `bun run admin gen-key --id k1` prints a line.

Changing the master key: configure the new one next to the old one and restart. `vault.upkeep()` runs at boot and hourly. It locks environment keys again with the current master key and recovery key, and moves values from before environment keys (their `kek_id` is a local key id) onto their environment's key. Only locks change, never `ciphertext`. When the log says `key_upkeep` with `failed: 0`, remove the old key. Removing it too early gives locked mode, not lost data.

Recovery: the private recovery key is a file kept off every server. When KMS is gone for good:

1. `HUSH_MASTER_KEYS=<new line> bun apps/api/src/backup.ts restore <object> <new file> <recovery key file>`
2. `HUSH_DB_PATH=<new file> HUSH_MASTER_KEYS=<new line> bun run admin recover --recovery-key <file>`
3. Start the API on that file with the new master key.

Canary: plaintext `hush-kek-canary`, AAD `hush/v1|canary|<id>`, locked directly by each master key and checked at boot; a missing row is created. A master key that does not match the database, or one that stored rows need and is not configured, logs `kek_canary_mismatch` and locks hush until a restart: `/healthz` 503 with `kek:false`, every other route 503 `kek_unavailable`. KMS being down does not lock anything. `/healthz` checks the primary canary, at most once a minute with KMS.

Decrypt paths (the only places `openSecret` runs):
- `GET E/secrets/:key` (reveal), audited `secret.reveal`. A session gets the value sealed for its browser tab, see section 5.
- `GET E/export` on a 200 (tokens only; a session gets 403), audited `secrets.export` with `{count}`. A matching `If-None-Match` returns 304 before any read or decrypt, audited `secrets.export` with `{unchanged: true}`.
- `POST E/secrets/:key/restore`: decrypt the version under its original context, re-seal with a fresh DEK as a new version.
- `POST E/secrets/copy`: decrypt source rows, re-seal under the target context.

Never decrypted: projects list, matrix, `E/secrets` list, versions list, tokens, audit, `/v1/me`. Their responses carry no values.

## 5. Auth

Better Auth (`auth/better-auth.ts`), mounted in the API process:
- `baseURL` and `trustedOrigins` = `HUSH_UI_ORIGIN`; `basePath` `/api/auth`. The Origin check on POST is the CSRF defence, which is why the proxy forwards `origin`.
- Email and password, `minPasswordLength: 12`, plus optional GitHub. Only the routes in `AUTH_ROUTES` exist; every other Better Auth path is 404. Cookie prefix `hush`; session cookie `__Secure-hush.session_token` on https, `hush.session_token` on http. HttpOnly, SameSite=Lax, host-only on the UI origin.
- Sessions: 14 days, refreshed after 1 day, `cookieCache` off so deleting a row revokes on the next request.
- Signup: `HUSH_SIGNUP=first-user` (default) allows only the first user; `open` allows anyone, and production refuses to start with it unless email and the bot check are configured. With email on, a sign-up has no org and no session until its 6-digit code and password are both checked; unfinished sign-ups are dropped after 24 h. An address that already has an account gets the same response and a notice by email. `admin create-user` always works.
- Bot check (`auth/bot-check.ts`, Cloudflare Turnstile): with `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` set, email sign-up needs a passed check. A refused check is `bot_check_failed`; Cloudflare not answering is `bot_check_unavailable`. GitHub sign-up is not checked.
- `session.create.before` rejects disabled users after password verification (403 `user_disabled`). A wrong password still gets the generic 401.
- Authenticator (optional per account, `twoFactor` plugin): after the password or GitHub, `/two-factor/verify-totp` or `/verify-backup-code` creates the session. The only other path that can create one for an account with an authenticator is a passkey. "Trust this device" lasts 30 days and ends when the password changes or the authenticator is turned off. Turning it on signs out every other session.
- Passkeys (`auth/passkeys.ts`): the relying party is the `HUSH_UI_ORIGIN` host, so they stop working if that host changes. Every use needs the fingerprint, face or PIN, so a passkey counts as both factors. Signing in uses Better Auth's plugin; adding, listing and removing go through `/v1/me/passkeys`, because the plugin's own routes ask for no proof of identity. A challenge works once and for 5 minutes.
- Confirming identity (`auth/confirm.ts`): changing the password, setting up the authenticator, connecting or disconnecting GitHub and creating a token ask again. A passkey always works. Without one the method is the authenticator or a backup code if one is set up, else the password, else an emailed code. Turning the authenticator off and replacing backup codes need the password and a code or passkey. Opening secrets asks once per session, then again after 30 minutes, see below.
- Browser sign-in for the command line (`routes/cli-login.ts`, `services/cli-logins.ts`): `POST /v1/cli-login` takes a one-time P-256 public key and the computer's name, and answers an id, a secret for polling, a code and the address `/connect?request=<id>`. The page shows the code, computer and IP, and only a session that proves who it is can approve. Approving makes a token (`login`, 90 days, chosen scope) and seals it for the public key, so it is in no page, log or table. Requests are in memory, last 10 minutes and are answered once. A login token can't make other tokens: that needs the browser.
- GitHub links only from a signed-in session. A GitHub sign-in whose email matches an existing account is refused, not merged.
- Email (`services/mailer.ts`, Resend): codes last 10 minutes and are never logged. Sending runs in the background and never fails a request. Account changes send a notice. Codes: an address gets at most 5 an hour and 10 a day for sign-up and password reset, and a user at most 3 per 10 minutes and 20 a day for confirming changes.
- Alerts (`services/alerts.ts`) email the account owner and never block a request:
  - A sign-in from a browser that has not signed in to this account before. Known browsers hold a signed `hush.device` cookie for a year; a password change, reset or turning the authenticator off forgets the others. None in the first 15 minutes of an account. Using a stolen session cookie is not a sign-in, so it sends nothing.
  - A new API token.
  - A token used from a new network (IPv4 /16, IPv6 /32). Someone on the same provider can go unnoticed. The first use is not reported.
  - A token that reads 10 different secrets one at a time, or exports 5 different environments, within an hour.
  - At most 5 emails a day per kind and per token (or user). The audit log gets every `token.new_network` and one `token.bulk_read` an hour. The last two stop when `alerts` is off for the token. Only a signed-in user can turn it off, after confirming identity.
- Opening secrets (`services/reads.ts`): a session gets 403 `confirm_required` until `POST /v1/me/confirm-reveals`, which lets that session open secrets for 30 minutes (`LIMITS.revealMinutes`). The check runs before anything is decrypted, so a stolen cookie alone opens nothing. Tokens are not asked. The state is in memory.
- Sealed reveals (`packages/shared/src/seal.ts`): the tab makes a one-time P-256 key it cannot export and sends the public half in `x-hush-seal-key`. The API answers `sealed`, never `value`: ECDH, HKDF-SHA256, AES-256-GCM, bound to org, project, environment and key, padded to 256 bytes. The web server and anything that reads its traffic or logs see only the box. It does not stop someone who can change the page's code. A session without the header gets 400.
- Sealed saves (`services/seal-keys.ts`, `apps/web/lib/save-secrets.ts`): before each save the tab asks `GET /v1/seal-key` and sends `{sealed}`, the usual JSON body locked to that key. A session that sends a plain value gets 400; tokens and the CLI send plain bodies over HTTPS as before. The API's key is in memory only, changes every hour and opens boxes for at most one more hour, so recorded traffic stays closed even to someone who later gets into the API. A restart in the middle of a save gives 400 "Nothing was saved. Try again." A new API token shown in the dashboard and passwords at sign-in are not sealed.
- Password guesses are also counted per account, whether or not the address exists, and across all IPs. A browser that has signed in to the account before is not counted, so a stranger cannot lock the owner out.
- Password reset by email (`services/recover.ts`) signs out every session, revokes the user's API tokens, removes their passkeys, disconnects GitHub and pauses their Vercel connections until someone connects Vercel again. `admin set-password` does the same. It does not turn the authenticator off. A browser that has signed in to the account before has its own limit on reset emails, so a stranger who uses up the limit can't stop the owner.
- Deleting an account (`services/erase.ts`): `POST /v1/me/delete` or `admin purge-user` removes the user, their org, projects, secrets, tokens and audit rows in one transaction. One `user.delete` row stays, with the user id and no name or email. `secure_delete` overwrites the freed pages and the WAL is truncated. Backups keep a copy for up to 14 days. A deleted project is only hidden at first; a job at boot and once a day erases projects deleted more than 30 days ago.
- A lost authenticator with no backup codes: `admin reset-2fa --email`.
- The audit plugin (last in the list, so it sees the final response) writes the `auth.*` rows.
- `normalizeAuthResponse` rewrites Better Auth 429s to `rate_limited` with `retryAfterSeconds`, `Retry-After`, `X-Retry-After`.

API tokens (`auth/api-token.ts`, no Better Auth import):

| property | value |
|---|---|
| format | `hush_` + base64url(32 random bytes) = 47 chars; checked against `^hush_[A-Za-z0-9_-]{43}$` before any DB read |
| storage | sha256 hex in `token_hash`; first 6 chars after `hush_` in `display_prefix` |
| scope | `read` or `write` |
| restriction | optional project; optional environment (needs the project) |
| expiry | optional, `expiresInDays` 1 to 3650 or `expiresInHours` 1 to 168 (hours win; clients send both so an older API still sets an expiry); checked against the API server clock. The dashboard, `hush token create` and `admin create-token` default to 90 days |
| minting | a dashboard session must also confirm identity with `password` or `code` (5 attempts / 60 s per user); a token principal does not |
| rejected when | unknown hash, `revoked_at` set, expired, owner `disabled_at` set: 401 |

Disabled users (`admin disable-user --email`): one transaction sets `disabled_at`, deletes all sessions, revokes all tokens, writes `user.disable`. Both auth paths reject the user from then on.

Rate limits:

| limiter | key | limit |
|---|---|---|
| Better Auth `/sign-in/email` | client IP | 5 / 60 s |
| `/sign-in/email`, unknown browser | email | 10 / 15 min and 50 / day |
| Better Auth `/sign-up/email` | client IP | 3 / hour |
| `/sign-in/social` | client IP | 10 / 60 s |
| emails to one address | email | 5 / hour |
| identity check | userId | 5 / 60 s; codes also 10 / 15 min |
| emailed confirmation code | userId | 3 / 10 min |
| Better Auth, other `/api/auth/*` | client IP | 100 / 60 s |
| failed token auth (`TokenBucketLimiter`) | client IP | 30 / 60 s; also one `token.auth_failed` audit row per IP per minute |
| authenticated `/v1/*` | userId or tokenId | 600 / 60 s |
| authenticated `/v1/*`, a user's sessions and tokens together | userId | 1200 / 60 s and 30,000 / 24 h |

Stored per org (`services/quota.ts`, `LIMITS`): 100 projects, 20 environments per project, 1000 secrets per environment, 100 tokens, 10 MiB of values including old versions. Bodies to `/api/auth/*` stop at 64 KiB.

All are in-memory and reset on restart. Over limit: 429 `rate_limited` with `retryAfterSeconds` and both retry headers.

Browser rules:
- Web (`apps/web/lib/csp.ts`, set in `proxy.ts` on every page): scripts run only with the nonce made for that request, plus what they load (`strict-dynamic`). Requests go to hush only, nothing may frame hush, and the only outside origins are Turnstile (frame) and `cdn.fontshare.com` (font files). Because of the nonce every page renders per request. `next.config.ts` adds HSTS with subdomains, `nosniff`, `X-Frame-Options`, `Referrer-Policy`, `Cross-Origin-Opener-Policy` and `Permissions-Policy`.
- API (`middleware/secureHeaders.ts`): HSTS, a CSP that allows nothing, `nosniff`, no framing, no referrer, and `no-store` unless a route sets its own.
- `HUSH_API_URL` must be `https` unless it is this computer; otherwise every call from the web app fails.

Policy (`auth/policy.ts`): effective permission = role grants intersected with token scope grants (role read live from `org_members`).

| | org.read, project.read, secret.list | secret.read, secret.export | project.write, env.write, secret.write | project.delete, env.delete | token.read | token.manage | audit.read |
|---|---|---|---|---|---|---|---|
| owner, admin | yes | yes | yes | yes | yes | yes | yes |
| member | yes | yes | yes | yes | yes | yes | no |
| viewer | yes | no | no | no | yes | no | no |
| token `read` | yes | yes | no | no | no | no | no |
| token `write` | yes | yes | yes | unrestricted only | unrestricted only | unrestricted only | unrestricted only |

Token restrictions: a different project or env = 404. Restricted tokens cannot create projects (403). Env-restricted tokens cannot do env-wide or project-wide writes (403). Any token may revoke itself. New tokens cannot exceed the creator's scope or restriction (403), and end no later than the token that made them. Revoking a token in the dashboard also revokes the tokens it made (`api_tokens.parent_id`); a token that revokes itself leaves them.

**404 vs 403.** Missing, soft-deleted and other-org resources, and values outside a token's restriction, are 404. A token limited to one environment still sees the names, key counts and revisions of the other environments in its project. 403 means you can see the resource but your role or scope cannot do the action.

## 6. API surface

Common to every `/v1/*` route: 401 `unauthenticated`, 404 `not_found` (org, project or env did not resolve), 429 `rate_limited`, 400 `validation_failed` (bad JSON, schema, or body over 1 MiB), 500 `internal`, 503 `kek_unavailable`. Errors are `{error:{code,message,requestId,details?,retryAfterSeconds?}}`. `E` = `/v1/orgs/:org/projects/:project/envs/:env`. Auth: S = session via proxy, T = any token, Tw = write token, Twu = write token with no restriction.

| resource | method, path | auth | action | extra codes |
|---|---|---|---|---|
| health | `GET /healthz` | none | - | 503 with `db:false` or `kek:false` |
| auth | `GET, POST /api/auth/*` | proxy secret | - | 404 without secret, 403 `user_disabled` / `signup_closed`, 429 |
| | `GET /auth-config` | none | - | `{signup, github, email, botCheck, vercel}`: what the sign-in page and dashboard may offer; `botCheck` is the Turnstile site key or null |
| me | `GET /v1/me` | S, T | - | `security` is null for tokens |
| | `POST /v1/me/confirm-code` | S | - | emails a code to a user with no password and no authenticator; 204 |
| | `POST /v1/me/confirm-reveals` | S | - | `{password?, code?}`; opens secrets past the limit for 30 minutes, 204 |
| | `GET /v1/me/passkeys` | S | - | `{passkeys: [{id, name, createdAt, lastUsedAt}]}` |
| | `POST /v1/me/passkeys/options`, then `POST /v1/me/passkeys` | S | - | proof, then `{response}` from the browser; 204 |
| | `POST /v1/me/passkeys/:id/remove` | S | - | proof; 204 |
| | `POST /v1/me/passkeys/confirm-options` | S | - | challenge for `passkey` in a proof |
| | `POST /v1/me/github/disconnect` | S | - | proof `{password?, code?, passkey?}`; 409 if GitHub is the only way to sign in |
| | `POST /v1/me/delete` | S | - | proof; erases the account and everything in it, 204 |
| | `DELETE /v1/me/tokens` | S | - | revokes all of the caller's own tokens, `{revoked}`; 403 for tokens |
| projects | `GET /v1/orgs/:org/projects` | S, T | project.read | |
| | `POST /v1/orgs/:org/projects` | S, Tw | project.write | 403 restricted token, 409 slug taken |
| | `GET .../projects/:project` | S, T | project.read | |
| | `PATCH .../projects/:project` | S, Tw | project.write | |
| | `DELETE .../projects/:project` | S, Twu | project.delete | soft delete, 204 |
| | `GET .../projects/:project/matrix` | S, T | secret.list | |
| envs | `POST .../projects/:project/envs` | S, Tw | env.write | 403 env-restricted, 409 slug taken |
| | `DELETE E` | S, Twu | env.delete | 409 has secrets without `?force=true` |
| secrets | `GET E/secrets` | S, T | secret.list | not audited |
| | `GET E/secrets/:key` | S, T | secret.read | audited reveal, `no-store`; 403 `confirm_required` for sessions past the limit |
| | `PUT E/secrets/:key` | S, Tw | secret.write | 201 or 200; 412 `If-Match` mismatch (`"0"` = create-only); 400 over 1000 keys or 64 KiB |
| | `DELETE E/secrets/:key` | S, Tw | secret.write | 204 |
| | `GET E/secrets/:key/versions` | S, T | secret.list | metadata only |
| | `POST E/secrets/:key/restore` | S, Tw | secret.write | new version |
| | `POST E/secrets/batch` | S, Tw | secret.write | one transaction, max 500 keys; 409 with `createOnly` and an existing key |
| | `POST E/secrets/copy` | S, Tw | secret.write + secret.read on source | 400 same env, 404 source missing |
| sign-in from a computer | `POST /v1/cli-login`, `POST /v1/cli-login/:id/poll` | none | | limited per IP; the poll needs the secret from the first answer |
| | `GET /v1/cli-logins/:id`, `POST /v1/orgs/:org/cli-logins/:id/approve`, `POST /v1/cli-logins/:id/deny` | S | token.manage | 404 unknown or expired, 409 already answered; approving sends `scope` and `password` or `code` |
| export | `GET E/export` | T | secret.export | 304 on `If-None-Match`; `ETag: W/"<envId>:<revision>"` |
| shared keys | `GET /v1/orgs/:org/shared` | S, T | secret.list | names, versions, who uses each and when it was last read; 404 for a token with a restriction. Values go through `E/secrets*` with the project `@shared` |
| | `POST E/links` | S, Tw | secret.write + secret.read on `@shared` | `{links: [{key, shared: {key, env}}], replace}`; all or nothing; 409 when a key exists, without `replace` |
| | `DELETE E/links/:key` | S, Tw | secret.write + secret.read | the key keeps the value as its own |
| ask for a key | `GET E/key-requests` | S, T | secret.list | links that still work, without their secret |
| | `POST E/key-requests`, `DELETE E/key-requests/:id` | S | secret.write | `{keys}`, 1 to 20; answers the link once; 409 when a key exists; 403 after two reports in 30 days |
| | `POST /v1/key-requests/open`, `/fill`, `/report` | the secret in the link, through the web server only | - | 60 opens and 20 answers per address in 10 minutes; one 404 for used, cancelled, expired and unknown; `fill` takes a sealed box and never replaces a value |
| tokens | `GET /v1/orgs/:org/tokens` | S, Twu | token.read | |
| | `POST /v1/orgs/:org/tokens` | S, Twu | token.manage | 403 broader scope, 404 unknown project/env; sessions send `password` or `code`: 400 missing, 403 `invalid_password` / `invalid_code` |
| | `PATCH /v1/orgs/:org/tokens/:id` | S | token.manage | `{alerts, password?, code?}`; proof only to turn alerts off; 403 for someone else's token |
| | `DELETE /v1/orgs/:org/tokens/:id` | S, Twu, or the token itself | token.manage | 404 unknown id |
| audit | `GET /v1/orgs/:org/audit` | S, Twu | audit.read | `?group&project&cursor&limit` |
| vercel | `GET /v1/orgs/:org/vercel` | S | project.read | connection, links and the state of each target |
| | `POST /v1/orgs/:org/vercel/connect` | S | vercel.manage | proof; `{url}` on vercel.com |
| | `POST /v1/vercel/complete` | S | vercel.manage | `{code, state}` from the callback; 409 expired, or the team or org is taken |
| | `PATCH`, `DELETE /v1/orgs/:org/vercel` | S | vercel.manage | `{addNew}`; disconnect |
| | `GET .../vercel/projects`, `POST .../vercel/import`, `POST .../vercel/sync` | S | vercel.manage | list, add, send everything again; 409 with a plain message when Vercel refuses |
| | `PUT`, `DELETE .../projects/:project/vercel` | S | vercel.manage | link or change, `dryRun` only plans; unlink |
| | `POST /vercel/webhook` | signature | - | 401 wrong signature, else 204 |

The API sends no CORS headers. Only `E/secrets/:key` and `E/export` responses contain values; both send `Cache-Control: private, no-store`.

Public pages, static: `/`, `/security`, `/privacy`, `/terms`. `proxy.ts` sends `/` to `/open` for a browser with a session cookie, which redirects to the first org. `RESERVED_ORG_SLUGS` keeps orgs off these paths.

Visits: on the live Vercel deployment (`VERCEL_ENV=production`) the public and sign-in layouts load Vercel Web Analytics (`components/visits.tsx`). `visitUrl` in `lib/public-pages.ts` drops every dashboard address and every query except `utm_*`. The dashboard never loads it, and other copies of hush count nothing.

Dashboard routes at HEAD: `/login`, `/login/code`, `/login/sign-up`, `/login/reset`, `/`, `/[org]`, `/[org]/[project]`, `/[org]/[project]/[env]`, `/[org]/shared`, `/[org]/tokens`, `/[org]/vercel`, `/[org]/audit`, `/vercel/callback`, `/connect`, `/send`. `RESERVED_PROJECT_SLUGS` keeps projects off the pages of an org.

### 6.1 Shared keys (`apps/api/src/services/shared-keys.ts`)

One value for many projects. Shared keys live in a hidden project of the org (`projects.kind = "shared"`, slug `@shared`), made on the first write, so encryption, versions and restoring work as for any other secret.

- An environment holds a link, not a copy. Reading it opens the shared key with the key of the environment it lives in, on the spot.
- A write to a shared key raises the `revision` of every environment that links to it, in the same transaction. That refreshes the CLI cache and makes Vercel targets due.
- Writing to a linked key is a 409 that says where to change it. Unlinking keeps the value. A shared key that something links to can't be deleted.
- Triggers in the database refuse a link to another org, a link to a key that is not shared, and a link beside a value of the same name.
- A token for one project reads the shared keys that project links to, and nothing else in `@shared`. Only `E/secrets*` works there (`SHARED_PATHS` in `middleware/resolve.ts`), so it can't be exported whole, renamed or deleted.

### 6.2 Asking for a key (`apps/api/src/services/key-requests.ts`)

A link for someone without an account, who then sends keys straight into one environment.

- The link is `/send#<secret>`. A browser doesn't send the part after `#`, so it reaches no server log. The page passes it on in a request body, and the API keeps a hash.
- A link can add the keys it names and nothing else. It never shows a value, never replaces one, works once and ends after 7 days.
- It stops working when the project or org is deleted, or the person who made it is disabled or leaves the org.
- Values are sealed in the browser for the key of the API (`keyRequestContext` in `packages/shared/src/seal.ts`), so the web server sees only the box.
- The page names the email address of whoever made the link, not a name they chose, and offers to report it. A report closes the link and logs `key_request_reported` as a warning. After two in 30 days that person can't make links.
- Making, opening, sending, cancelling and reporting are in the audit log, and an email says when keys arrived.

### 6.3 Vercel (`apps/api/src/vercel/`)

Off unless `VERCEL_INTEGRATION_SLUG`, `VERCEL_CLIENT_ID` and `VERCEL_CLIENT_SECRET` are set.

- Connecting: `/connect` needs proof and stores the hash of a random `state` for 30 minutes, tied to the user and org. Vercel sends the browser to `/vercel/callback`, and `/complete` trades the code for an installation. `state` works once and only for the same user, so nobody can attach their team to someone else's org.
- Tokens: `client.ts` asks Vercel for a one-hour token per installation and keeps it in memory.
- Sync (`sync.ts`): a write to an environment raises its `revision`, which makes its targets due. A pass runs 400 ms after a write and once a minute, for 4 projects at a time and never twice for one. It lists the variables, sends only keys that are new or whose version changed, as `sensitive`, and removes keys hush sent that are gone from hush. A failure is retried after 1, 5, 15, 60 and then 360 minutes; the fourth in a row sends an email.
- Left alone: Vercel shows an integration only the variables it added, and answers `ENV_CONFLICT` when it saves a key someone else added. It can't edit or delete those either (checked against the live API on 2026-12-24). So hush learns of them from the refusal, keeps them in `skipped`, and tries again every 10 minutes and when Vercel reports a deleted variable.
- Redeploy (`deploy.ts`): Vercel copies variables into a deployment when it is made. A target keeps `changed_at`, when a value last changed, and `deployed_at`, the newest live deployment hush knows of. While the first is later, the dashboard asks Vercel for the state and offers to build the live production deployment again. It never happens by itself. Before it starts, hush sends whatever still waits, so a key deleted in Vercel to make room is never missing from the build. Needs the Deployments read and write scope.
- Webhooks: `project.created` adds a linked project when `add_new` is on, `project.removed` unlinks, `project.renamed` updates the name, `project.env-variable.deleted` tries skipped keys again, `integration-configuration.removed` marks the connection broken. A matching name is never enough to send secrets that are already in hush.
- Only a signed-in owner or admin decides where secrets go (`vercel.manage`). No token can. Each push writes a `vercel.sync` audit row with key names.

## 7. CLI

**Installing.** `curl -fsSL https://hush.offspace.studio/install | sh`. The web build runs `apps/cli/build.ts`, which bundles the CLI into one CommonJS file and writes it next to `apps/cli/install.sh` in `apps/web/public` (both gitignored). The script contains the SHA-256 of the file from the same build. It checks for macOS or Linux and Node 20+, downloads `/cli/hush.cjs`, compares the checksum, then puts the file in `~/.local/share/hush/hush.cjs` with a link at `~/.local/bin/hush` (`HUSH_INSTALL_DIR` moves the link). The `.cjs` name stops a `package.json` in a parent folder from changing how Node reads it. Running the script again updates. The checksum catches a broken or half-updated download. It does not protect against someone who controls the site, because both files come from there.

The CLI uses no Bun APIs, and the build fails if one gets in. Bun removes the test keychain from release builds (`HUSH_RELEASE`). To run the CLI tests against a built file on Node: `HUSH_TEST_BUILD=1 bun apps/cli/build.ts /tmp/hush && cd apps/cli && HUSH_TEST_CLI=/tmp/hush/cli/hush.cjs bun test`.

**From a checkout.** `apps/cli/bin/hush` is a shell launcher that runs `src/index.ts` with `bun --config=/dev/null --no-env-file`, so a `bunfig.toml` or `.env` in the current directory cannot run code or set variables. Node reads neither.

Arguments: (`node:util` `parseArgs`, `strict: true`). Every target command takes `--api`, `--org`, `-p/--project`, `-e/--env`, `-h/--help`. Diagnostics go to stderr, data to stdout.

| command | own flags | notes |
|---|---|---|
| `login` | `--api`, `--token` | Signs in through the browser, see section 5. `--token` asks for an API token at a hidden prompt, and all of stdin is read as one when it is not a TTY. The prompt names the API host. Without a host anywhere it signs in to hosted hush. A host that only `.hush.json` names has to be confirmed on a TTY and is refused otherwise. Tokens are checked with `GET /v1/me`. An API too old for browser sign-in gets the token prompt. |
| `logout` | `--keep-token` | Self-revokes the token on the server unless `--keep-token`, deletes its cache dir and host entry. |
| `whoami` | `--json` | |
| `up` | `-p`, `-y`, `--overwrite` | Signs in if needed, finds the project (`.hush.json`, else a name from the git remote, `package.json` or the folder), maps env files to environments (`env-files.ts`), saves what is missing with `createOnly`, reads it back and compares, writes `.hush.json`, and checks git. Replaces values only after a yes or `--overwrite`. Offers to delete a file only when hush holds everything in it, and never with `-y`. Without a terminal it needs `-y`. |
| `scan [FOLDER]` | `--dry-run`, `-y`, `--no-shared` | Finds folders with env files (`find-projects.ts`), without `node_modules`, build folders, hidden folders and links. Compares values on this computer only. Sends nothing before the user chose. Saves what is missing with `createOnly`, never replaces, and links equal values to one shared key. Writes `.hush.json` right after it made a project, so a scan that stopped goes on there. A `.hush.json` can only match the API and org of the sign-in, and `-y` leaves out a project whose env file came with the repo. Exit 1 when something was left out. |
| `init` | `--force` | Writes `.hush.json` in cwd (`api`, `org`, `project`, `environment`). Interactive picker without `-p`; env defaults to `dev`. |
| `run` | `--preserve-env[=K1,K2]`, `--command`, `--no-cache`, `--refresh`, `--no-stale` | Section 7.2. |
| `push vercel` | `--target`, `--vercel-project`, `--vercel-team`, `--only`, `--dry-run`, `-y` | Copies secrets to a Vercel project from this computer, with a Vercel token from `VERCEL_TOKEN` or a hidden prompt. |
| `check` | `--names-only` | Finds the variables the code reads (`code-uses.ts`, JavaScript and TypeScript) and compares them with an environment. Exit 1 when one is missing. Unused and suspect keys only warn. Reads the export, so the log shows it; `--names-only` lists names instead and skips most suspect checks. The code never leaves the computer. |
| `pull` | `--format dotenv\|shell\|json`, `-o/--out`, `--add-gitignore`, `--force` | Never uses the cache. |
| `ls` | `--reveal`, `--json` | `--reveal` reads export (audited `secrets.export`). |
| `get KEY` | | Audited `secret.reveal`. |
| `set KEY` or `set KEY=VALUE` | | `KEY=VALUE` warns about history and `ps`. Plain PUT, no `If-Match`. |
| `rm KEY` | `-y` | |
| `import FILE` | `--overwrite` | Shared `parseDotenv`, one `batch` call. |
| `token create` | `--name`, `--read-only`, `--expires-hours` (1 to 168), `--expires-days` (default 90), `--no-expiry`, `-p`, `-e` | Token alone on stdout. |
| `token ls` | `--json` | |
| `token revoke ID` | | Also deletes local cache dirs tagged with that id. |
| `cache clear` | | Deletes `<configDir>/cache/` and the keychain item. |

`up`, `scan`, `check` and `pull` look into folders that other people made. `git.ts` therefore runs git without what a repo's own settings can start: monitor, hooks, signature checks, fetching, and repos hidden in a clone as plain files. Nothing is written through a link that a repo brings (`.gitignore`, `.hush.json`). `test/hostile-repo.test.ts` holds the attacks.

### 7.1 Config precedence

| value | order (first wins) |
|---|---|
| API URL | `--api` > `HUSH_API_URL` > `.hush.json api` > the only host in credentials (two or more = exit 2) > hosted hush (`DEFAULT_API_URL`). With `HUSH_TOKEN` set, a host that only `.hush.json` names and that has no credentials entry is refused, exit 2 |
| token | `HUSH_TOKEN` > the sign-in kept for the resolved API URL (keychain, else the credentials file). `--token` on `login` only asks for one; no flag takes a token as its value. |
| org | `--org` > `HUSH_ORG` > `.hush.json org` > credentials `orgSlug` > first org from `GET /v1/me` |
| project | `-p/--project` > `HUSH_PROJECT` > `.hush.json project` > exit 2 |
| env | `-e/--env` > `HUSH_ENV` > `.hush.json environment` > exit 2 |

`.hush.json` is found by walking up from cwd, stopping at a directory that contains `.git`. Credentials: `${HUSH_CONFIG_DIR:-${XDG_CONFIG_HOME:-~/.config}/hush}/credentials.json`, mode 0600 in a 0700 dir, refused (exit 2) if group- or world-readable. One entry per API URL: `{tokenId, orgSlug, login?, token?}`. The token itself is in the OS keychain (service `hush-cache`, account `token:…`). Without a keychain it is `token` in this file, and `hush login` says so.

### 7.2 `run` and the cache

Child env = `process.env` minus `HUSH_TOKEN` and the variables that hold a hush server's own keys (the list is in `commands/run.ts`), then secrets applied on top. hush wins; overridden names (never values) go to stderr. `--preserve-env` keeps every existing var; `--preserve-env=A,B` keeps only those. Keys in `.hush.json required` that are missing: exit 1. No shell unless `--command`. SIGTERM, SIGHUP, SIGUSR1, SIGUSR2 are forwarded; SIGINT and SIGQUIT are left to the terminal on a TTY and forwarded otherwise. Exit = child's code, `128 + signal`, or 127 if not found.

Cache (`cache.ts`, `keychain.ts`), used only by `run`:
- Entry per (apiUrl, token, org, project, env) at `<configDir>/cache/<tokenFp>/<entryId>.qkc`. `tokenFp = sha256("hush-cache|"+token)[:32]`. Dirs 0700, files 0600, tmp-file + rename, `.lock` with 30 s staleness.
- File: `"HSC1" || nonce(24) || XChaCha20-Poly1305(cacheKey, nonce, AAD).encrypt(JSON)`, AAD `hush-cache/v1|<apiUrl>|<tokenFp>|<org>|<project>|<env>`. Any bad file is deleted and treated as a miss.
- Cache key: 32 random bytes in the OS keychain, service `hush-cache`, account `cache-key:<sha256(configDir)[:16]>`. macOS `/usr/bin/security` (written via `security -i` on stdin with `-T /usr/bin/security`), Linux `secret-tool` (needs `DBUS_SESSION_BUS_ADDRESS`). 2 s timeout per call.
- No keychain: cache off for that run (also when `security default-keychain` finds none, such as with a sandboxed `HOME`; hush checks first so macOS never shows its "Keychain Not Found" dialog), `hush: no OS keychain available; cache and offline use disabled`, and `<configDir>/cache/.nokeychain` suppresses re-probing for 1 hour. There is never a plaintext fallback.
- Freshness: `HUSH_CACHE_TTL` (default 60 s, max 3600) and `HUSH_CACHE_MAX_STALE` (default 259200 = 72 h, max 604800), both from `validatedAt`. Within TTL: zero requests. After it: `If-None-Match`; 304 refreshes `validatedAt`.
- Prod rule: slug `prod`, `production` or `prod-*` forces TTL and max-stale to 0. Every prod run revalidates; any network error or 5xx is exit 5. No override exists.
- Non-prod outage: entry younger than max-stale and no `--refresh`/`--no-stale`/`HUSH_NO_STALE=1` -> served with a `WARNING API unreachable` line. Otherwise exit 4.
- 401/403 deletes the token's cache dir; 404 deletes the entry. `set`, `rm`, `import` delete the matching entry. `--no-cache` or `HUSH_NO_CACHE=1` skips cache and keychain entirely.

### 7.3 Exit codes

| code | meaning |
|---|---|
| 0 | ok (or the child's 0) |
| 1 | general: 404 not found, 409/412, 429, `required` keys missing, pull safety refusals |
| 2 | usage or config: bad flags, no project/env/API URL, loose credentials file mode, `pull` to a TTY |
| 3 | auth: 401 or 403, not logged in |
| 4 | API unreachable or 5xx (incl. `kek_unavailable`), non-prod, no usable cache |
| 5 | API unreachable or 5xx on a prod env |
| 127 | `run`: command not found |
| other | `run`: child's exit code or `128 + signal` |

## 8. Deployment, secrets, backups

The API is one container with one disk: `Dockerfile` builds it, `/data/hush.db` holds everything, and `deploy/entrypoint.sh` moves the master key and the KMS credentials from the environment into files that only the process can read. Run exactly one copy, with HTTPS in front. The README has the steps. Migrations run at boot (`index.ts`); `db:migrate` does the same for development. In production the API refuses to start without an existing database.

Behind your own reverse proxy, commands reach the API with the address of that proxy unless the proxy connects over loopback or `HUSH_PROXY_RANGE` names its network, such as `10.0.1.0/24` (see client IP in section 2). Limits per address are otherwise shared by everyone. The proxy must set `X-Real-IP` itself, and anything else on that network is trusted too. Requests from the dashboard are not affected: they carry the address themselves.

Deploys: the old API has to stop before the new one starts, because both use the same disk, so there is a gap of about 5 s. On SIGTERM the API answers the requests that are running and leaves at once (`shutdown.ts`; the host waits up to 10 s). Reads from the web wait up to 8 s for the new version (`apps/web/lib/api-transport.ts`). Writes are never sent twice.

API config (`apps/api/src/config.ts`). Secrets are read from `$CREDENTIALS_DIRECTORY/<cred>`, then the file named by `<NAME>_FILE`, then `<NAME>`; missing = exit 1 at boot.

| name | credential | lost or leaked |
|---|---|---|
| `HUSH_KMS_CREDENTIALS` | `kms_credentials` | Lost: make a new key for the service account. Leaked: with a DB copy, values are readable until the account or the KMS key is disabled; every use is in Google's log. |
| `HUSH_MASTER_KEYS` | `master_keys` | Not used in production once KMS is set up. Lost without KMS: only the recovery key opens values. Leaked with a DB copy: all values readable. |
| private recovery key | never on a server | Lost: make a new pair and set `HUSH_RECOVERY_KEY`; `upkeep` does the rest. Leaked with a DB copy: all values readable. |
| `BETTER_AUTH_SECRET` | `better_auth_secret` | Lost or rotated: every dashboard session is invalid and every authenticator stops working; run `admin reset-2fa` for each affected user. CLI tokens unaffected. |
| `RESEND_API_KEY` | - | Lost: codes and notices stop; password sign-in still works. Leaked: someone can send email from the sending domain; use a sending-only key. |
| `TURNSTILE_SECRET_KEY` | `turnstile_secret_key` | Lost: email sign-up stops; nothing else does. Leaked: replace it in Cloudflare. |
| `GITHUB_CLIENT_SECRET` | - | Lost or leaked: replace it in the GitHub OAuth app. |
| `VERCEL_CLIENT_SECRET` | `vercel_client_secret` | Lost: sync stops until it is replaced. Leaked: with an installation ID from the database, variables in connected Vercel projects can be changed or removed, but sensitive ones not read; webhooks can be forged. Rotate it in the Vercel integration. |
| `HUSH_PROXY_SECRET` | `proxy_secret` | Lost: set a new one on the API and the dashboard. Leaked: `/api/auth/*` reachable directly and client IP spoofable; rotate both sides. |
| `HUSH_BACKUP_ACCESS_KEY`, `HUSH_BACKUP_SECRET_KEY` | - | Lost: backups stop. Leaked: backups can be deleted or downloaded, but not opened without the master or recovery key. |

Non-secret API env: `PORT` (8787), `HUSH_DB_PATH` (`./data/hush.db`), `HUSH_UI_ORIGIN` (`http://localhost:3000`), `HUSH_SIGNUP` (`first-user`), `HUSH_LOG_LEVEL` (`info`), `HUSH_HOST` (`127.0.0.1`), `HUSH_PROXY_RANGE`, `HUSH_BACKUP_BUCKET`, `HUSH_BACKUP_ENDPOINT` (https, S3 API), `HUSH_BACKUP_REGION` (`auto`), `HUSH_EMAIL_FROM`, `GITHUB_CLIENT_ID`, `TURNSTILE_SITE_KEY`, `VERCEL_INTEGRATION_SLUG`, `VERCEL_CLIENT_ID`, `HUSH_KMS_KEY` (`projects/…/cryptoKeys/…`), `HUSH_RECOVERY_KEY` (public half; required with KMS in production). Email needs `RESEND_API_KEY` and `HUSH_EMAIL_FROM`; GitHub needs email and both `GITHUB_*` values. Web env: `HUSH_API_URL`, `HUSH_PROXY_SECRET` (server-only, `lib/env.ts`).

Backups (`backup.ts`): hourly to `daily/<day mod 14>.backup` in a private bucket. Each one has its own key, locked by the master key and by the recovery key. Before it is saved, the copy is checked and every value of 20 random environments is opened; `restore` opens all of them. A restore is proven only when `/healthz` shows `kek:true` and a known key decrypts.

Admin script (`bun run admin`): `gen-key`, `gen-recovery-key`, `recover`, `create-user`, `disable-user`, `set-password`, `reset-2fa`, `purge-user`, `create-project`, `set-secret`, `create-token`. Each change writes an audit row with actor `admin`. `set-password` revokes the user's sessions, passkeys and API tokens (`--keep-tokens` keeps the tokens).

Dev caveat: Bun auto-loads `.env`, `.env.local` from the cwd. `bun run cli run ...` from the repo root therefore passes the root `.env.local` (master keys, proxy secret, auth secret) into the child's environment. Use `bun --no-env-file apps/cli/src/index.ts` when the child is anything you do not trust with those values.

### 8.1 The Vercel integration

Registered in the Vercel dashboard under Integrations, Developer. Redirect URL `<HUSH_UI_ORIGIN>/vercel/callback`, webhook URL `<API>/vercel/webhook`. Scopes: Projects read, Project Environment Variables read and write, Deployments read and write, Teams read. A scope added later must be approved by each team in Vercel. Turn on short-lived access tokens. Events: project created, removed and renamed, project environment variable deleted, and integration configuration removed.

## 9. Failure modes

| failure | API | dashboard | CLI `run` (non-prod) | CLI `run` (prod) |
|---|---|---|---|---|
| API down or unreachable | - | `api_unreachable`, health banner `down`; sign-in proxy returns 503 `api_unreachable` | cached entry within 72 h: warning + run; else exit 4 | exit 5, child not started |
| wrong or missing KEK | missing: exit 1 at boot; wrong: locked mode, `/healthz` 503 `kek:false`, all else 503 `kek_unavailable`; KMS down: only opening and saving values answer 503 | banner `degraded`; pages show `kek_unavailable` | same as API down (503 is a 5xx) | exit 5 |
| DB locked | `busy_timeout` 5 s, then 500 `internal`; single process makes this rare (admin script running in parallel is the usual cause) | error state | 500 -> treated as 5xx: stale or exit 4 | exit 5 |
| disk full | SQLite write fails -> 500, transaction rolled back; reads keep working | writes fail | reads fine | reads fine |
| token revoked or expired | 401 | n/a | token cache dir deleted, exit 3 | exit 3 |
| user disabled | sessions deleted, tokens revoked | next request 401 -> `/login`; sign-in shows "This account is disabled" | exit 3 | exit 3 |
| keychain unavailable | - | - | notice, runs online only; outage = exit 4 | unchanged (prod never uses cache) |
| clock skew | token expiry uses the API clock | session expiry is server-side | a client clock set back keeps an entry "fresh" past its TTL; set forward forces revalidation | unaffected (always revalidates) |
| rate limited | 429 + `Retry-After` | countdown on `/login` | exit 1, `Too many requests. (rate_limited)` | exit 1 |

The clock-skew and disk-full rows are derived from the code paths, not from tests.

## 10. Not built

- `admin purge-project`.
- Native release binaries. The CLI installs as one file that runs on Node. The Windows keychain backend exists in code, but the installer supports only macOS and Linux.
- Short-lived CI identity (OIDC). CI uses API tokens.
- Deploys without a gap, and more than one API process. Both need a database that is not a file on one disk.
