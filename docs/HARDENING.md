# quickie hardening plan: first release other people can use

Frame: the single VPS (systemd) + Vercel topology from PLAN F1-F3, one operator and a few friends.
This is the work that stands between the current build and handing it real side-project credentials.

## Threat model delta

- Old frame: one operator who knows the internals.
- New frame: a hobbyist who follows the README, mistypes paths, has no backups and loses paper.
- Requirement: the product fails loudly on misconfiguration instead of running and looking healthy.
- `deploy/` does not exist. Nothing installs Litestream, so by default there are **no backups at all**.
  Today LOSS is a bigger risk than LEAK.

## Blockers found in the current build

1. **A new key boots healthy over data it cannot decrypt.** `apps/api/src/crypto/canary.ts:34-39`
   creates a canary for any keyring id with no row. Lose `k1`, boot with only `k2`: the API does not
   lock, `/healthz` reports `kek:true`, exports 500 (`envelope.ts:77-78`), and new writes land under `k2`.
2. **A bad DB path silently creates an empty vault.** Default `./data/quickie.db` (`config.ts:54`),
   `client.ts:11-12` does `mkdir` + `create:true`. Started from the wrong directory the API serves an
   empty vault, and with `first-user` signup (`better-auth.ts:66`) the first stranger through the proxy
   becomes owner.
3. **Master key from an env var is accepted in production.** `config.ts:35-36` puts the key in
   `/proc/*/environ` and shell history.
4. **The CLI accepts `http://` for any host** (`apps/cli/src/config.ts:123`): bearer token in clear.
5. **`pull > .env` skips every guardrail.** `pull.ts:135` refuses only when stdout is a TTY, so a
   redirect writes 0644 under the default umask and the gitignore check never runs.
6. **Tokens never expire by default.** Web `create-token-panel.tsx:52` defaults to "never"; CLI
   `token.ts:39-46` has no default.
7. **`quickie run` leaks the server's own secrets into the child.** Bun auto-loads `.env.local` from the
   working directory, so running the CLI from the repo root hands the child `QUICKIE_MASTER_KEYS`,
   `QUICKIE_PROXY_SECRET` and `BETTER_AUTH_SECRET`. Confirmed with `bun -e`. Any app launched this way
   inherits the master key.

## LOSS

| Item | In/out | Kind |
|---|---|---|
| Wrong or lost key boots "healthy" (blocker 1) | IN H1 | code |
| Empty DB from a bad path (blocker 2) | IN H1 | code |
| No backups exist (no `deploy/`, no Litestream) | IN H2 | code + deploy files |
| Bad restore not noticed until needed | IN H2 `admin verify-backup` | code |
| Forgotten master key | IN H3: documentation, checklist, `doctor` check. No escrow, no server-side recovery. | doc + small code |
| Losing `BETTER_AUTH_SECRET` (logs everyone out, no data loss) | IN H3 recovery kit | doc |
| Dead VPS | H2 restore runbook + H3 kit | doc |
| Corrupt SQLite | H2/H3 `PRAGMA quick_check` | code |

## LEAK

| Path | In/out | Kind |
|---|---|---|
| `.env` committed via `-o` | already handled (`pull.ts:97-112`) | exists |
| `.env` via redirect, or world-readable (blocker 5) | IN H4 | code |
| Token over http (blocker 4) | IN H4 | code |
| Revoked token still decrypting cache | Partly IN H4. Remote wipe is impossible. `run` already wipes on 401; H4 extends that to every command and cuts default `maxStale` 72h -> 24h. Offline machines retain access until `maxStale` expires. | code |
| Shared machine or stolen laptop | Doc: FileVault/LUKS, `logout`. Cache is useless without the keychain item; `credentials.json` holds the token in clear at 0600. | doc |
| Forever tokens | IN H5 | code + UI |
| CI logs | IN H8 recipe, optional `--mask-github` | doc + small code |
| Clipboard and shell history | Exists: reveal hides after 30s, `set KEY=VALUE` warns. Clipboard clearing is out (unreliable in browsers). | doc |
| Error pages | `app.ts:153-161` returns a generic 500. Nothing to add. | none |
| Backups in a bucket | Ciphertext + metadata (emails, key names). Doc: private bucket, scoped R2 key, never put `master_keys` in it. | doc |
| Master key in an env var (blocker 3) | IN H1 | code |
| Server keys leaking into a `run` child via Bun's `.env.local` (blocker 7) | IN H4 | code |

## Milestones, ordered by risk reduction per hour

Every milestone ends with `bun run check && bun test` -> `0 fail`, is one commit, and reverts with `git revert`.

### H1 Boot safety (~3h)

Never serve or write under a key or DB that does not match the data.

- `checkKekCoverage(db, kr)` in `crypto/canary.ts`: `SELECT DISTINCT kek_id` across `secrets` and
  `secret_versions`; throw `CanaryMismatchError` if any id is missing from `kr.keys`. Also throw if
  `kek_canary` has rows and none of the keyring ids has a row, so a fresh key cannot create its canary
  next to orphaned ones.
- Call it at boot (`app.ts:85-90`, locked-mode path) and in `admin.ts:76-80`.
- `loadConfig`: when `NODE_ENV=production`, require an absolute `QUICKIE_DB_PATH` and reject the master
  key coming from an env var (only `CREDENTIALS_DIRECTORY` or `_FILE`). Throw `ConfigError`.
- `createDb(path, { mustExist })`: production boot passes `mustExist: true`; a missing file fails with
  `config_error` "db not found; run `bun run admin init-db`". Add `admin init-db`.
- Tests: `apps/api/test/boot-safety.test.ts`.
- Verify: `bun test apps/api/test/boot-safety.test.ts` -> `0 fail`, covering k1 data + k2-only keyring
  -> `/healthz` 503 `kek:false`, and production + relative path -> `ConfigError`.
- Not protected: a key that is really gone. This only stops the damage spreading.

### H2 Backups that are proven (~5h)

- `deploy/quickie-api.service` per F2 with `Environment=NODE_ENV=production`.
- `deploy/litestream.yml` and `deploy/litestream.service` per F3.
- `admin backup --out FILE`: `VACUUM INTO`, mode 0600.
- `admin verify-backup FILE`: read-only copy, `PRAGMA integrity_check`, migration-journal match, canary
  and coverage checks against the current keyring, decrypt every `secrets` and `secret_versions` row in
  memory. Prints `ok: N secrets, M versions, 0 failed` (counts only) and exits 1 on any failure.
- `docs/OPERATIONS.md`: restore drill (F3 steps + `verify-backup`), quarterly.
- Tests: `apps/api/test/backup.test.ts` (round trip, tampered byte, wrong keyring).
- Verify: `bun run admin backup --out /tmp/b.db && bun run admin verify-backup /tmp/b.db; echo $?`
  -> `ok: ... 0 failed`, `0`.
- Not protected: master key loss (ciphertext only), or an operator who never sets up R2.

### H3 Recovery kit and `admin doctor` (~4h)

The master-key answer is documentation, a checklist and a check. There is no escrow.

- `docs/RECOVERY.md`, one printable page: `master_keys`, `better_auth_secret`, `proxy_secret`, R2
  credentials; two copies (password manager + paper/USB); what losing each costs.
- `admin key-fingerprint`: first 16 hex of `sha256("quickie-kek-fp|" + key)` per key id, so paper can be
  checked against the live key.
- `admin doctor` exits 1 on any FAIL:
  credential and DB file modes; absolute DB path; canary + coverage; `quick_check`; backup age (newest
  `litestream snapshots` entry if on PATH, else newest file in `QUICKIE_BACKUP_DIR`, FAIL > 48h); master
  key read from env; `signupMode=open`; non-https `uiOrigin`; counts of never-expiring tokens and tokens
  unused >= 30 days.
- Tests: `apps/api/test/doctor.test.ts`.
- Verify: on the dev DB, `bun run admin doctor` -> `ok|WARN|FAIL <check>` lines, ending
  `backup: FAIL (none found)`, exit 1.
- Not protected: a user who ignores it. Nothing does.

### H4 CLI leak guardrails (~3h)

- `normalizeApiUrl` rejects `http:` unless host is `localhost`, `127.0.0.1`, `::1`, or
  `QUICKIE_ALLOW_HTTP=1`. Exit 2.
- `pull` without `-o`: `fstatSync(1)`. If stdout is a regular file with `mode & 0o077`, refuse
  ("stdout file is readable by others; use -o FILE"). If stdout is a regular file inside a git worktree,
  refuse unless `--force` (its path cannot be gitignore-checked).
- On 401 from any command, `http.ts` deletes that token's cache directory (today only `run` does).
- `DEFAULT_MAX_STALE_SEC` (`cache.ts:33`): 259200 -> 86400. Update PLAN D6.
- Strip inherited server secrets from the child (blocker 7): `run` deletes any key matching
  `/^(QUICKIE_|BETTER_AUTH_)/` that it did not itself inject, unless `--preserve-env KEY` names it.
  Same for `pull`'s shell output? No: `pull` writes only the fetched keys.
- Tests: extend `pull.test.ts`, `precedence.test.ts`.
- Verify: `bun test apps/cli` -> `0 fail`; `umask 022; bun run cli pull -p demo -e dev > /tmp/x.env;
  echo $?` -> `2`.
- Not protected: `pull | tee .env`, same-user malware.

### H5 Token hygiene (~4h; UI part to the designer)

- Web default expiry `"90"` (`create-token-panel.tsx:52`). CLI `--expires-days` defaults to 90,
  `--no-expiry` opts out. API keeps accepting null (additive).
- `/v1/me` `token` gains `expiresAt` (`routes/me.ts:31-46`, `MeResponse`).
- CLI warns on stderr at <= 7 days remaining, at most once a day (stamp in the config dir).
- `quickie token rotate`: unrestricted write tokens only; mint same scope/expiry, save credentials,
  self-revoke old, wipe its cache dir. Restricted tokens exit 2 with a pointer to the dashboard.
- Tokens page: "unused 30d+" and "expires in N d" badges.
- Tests: `apps/api/test/tokens.test.ts`, `apps/cli/test/token.test.ts`.
- Not protected: a leaked token used before it expires. Last-used email alerts are out (no email provider).

### H6 `quickie doctor` (~3h)

- Checks: credentials mode; https API; `/healthz` reachable with `kek:true`; version drift against
  `/healthz` `version` (WARN on major.minor mismatch); token expiry/scope/restriction from `/v1/me`;
  keychain probe + cache dir modes; `.env*` tracked by git (`git ls-files`) -> FAIL, untracked but not
  ignored -> WARN.
- Files: `apps/cli/src/commands/doctor.ts`, `index.ts`.
- Verify: `bun test apps/cli/test/doctor.test.ts` -> `0 fail`.
- Not protected: secrets already pushed; the line tells the user to rotate them.

### H7 Audit expectations (~2h)

- Migration: `BEFORE UPDATE` and `BEFORE DELETE` triggers on `audit_log` that `RAISE(ABORT)`. No code
  deletes audit rows today.
- Test: every value-returning route (reveal, export) and every copy writes exactly one row; a direct
  delete/update aborts.
- Doc: append-only against app bugs, not against root on the VPS. No hash chain.
- Verify: `bun test apps/api/test/audit.test.ts` -> `0 fail`.

### H8 `admin rotate-kek` and CI recipe (~4h)

- rotate-kek per PLAN B5 using `rewrapDek` (`envelope.ts:100`): `--dry-run` counts, 500 rows per
  transaction, `kek.rotate` audit row, then decrypt-verify every row.
- `apps/api/test/rotation.test.ts` per the PLAN appendix.
- `docs/CI.md`: read-only, env-restricted token with `--expires-days 30`, stored as a CI secret,
  consumed with `quickie run`.
- Optional: `run --mask-github` emits `::add-mask::` per value when `GITHUB_ACTIONS=true`.
- Not protected: rotate-kek fixes neither key loss nor a DB+key that was already copied; it limits
  forward exposure only.

## Out of scope, with reasons

- `admin purge-user`: one operator plus friends; `disable-user` already revokes everything.
- Encrypted vault export (`export --backup`): adds another passphrase to lose. Litestream +
  `verify-backup` + `pull --format json` cover dead-VPS recovery.
- Escrow infrastructure: no server-side recovery by design. H3 is the whole answer.
- Two proxy secrets at once: rotation means minutes of login outage; documentation only.
- Reveal-specific rate limit: `export` already returns everything in one call; 600/min per principal
  plus the audit trail stays.
- Persistent rate limits, OIDC, audit hash chains, encrypted key names, JS plaintext zeroing, CLI token
  in the keychain: cost far exceeds this audience's risk.

## Verdict

Not safe to hand over production creds until H1 and H2 ship.

The crypto and authz are fine. The danger is operational: lose the key and the API still boots healthy;
a wrong working directory gives an empty, unclaimed vault; nothing makes a backup unless the user builds
it themselves.

After H1-H3: yes for dev and staging, and yes for production provided the recovery kit is printed and one
restore drill has passed `verify-backup`. H4-H5 should follow before handing it to friends, because
http tokens and never-expiring tokens are exactly the mistakes they will make.
