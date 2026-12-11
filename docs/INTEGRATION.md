# Using quickie from your apps

How to get secrets from quickie into your other projects: local dev, files, CI and common frameworks. For internals see [ARCHITECTURE.md](ARCHITECTURE.md). The spec is [PLAN.md](PLAN.md).

## Mental model

- A project is one app or deployable (`my-api`, `my-site`).
- An environment is one copy of its config: every project starts with `dev`, `staging`, `prod`; you can add more.
- A key is one env var name: uppercase `A-Z 0-9 _`, not starting with `QUICKIE_`. Values are up to 64 KiB.
- Projects do not inherit from each other. A key shared by two apps is copied, not linked.
- `quickie run` puts values into a child process's environment. Nothing is written to disk unless you ask for a file.

## Getting the `quickie` command

There are no release binaries yet. The CLI runs with Bun from a checkout of this repo. Commands in this guide written as `quickie ...` assume this alias:

```sh
# in ~/.zshrc or ~/.bashrc; adjust the path to your checkout
alias quickie='bun --no-env-file /path/to/quickie/apps/cli/src/index.ts'
```

`--no-env-file` matters. Bun auto-loads `.env` and `.env.local` from the current directory. Without the flag, the CLI picks up whatever is in your app's dotenv files and passes it to the child. From the quickie repo root, `bun run cli ...` does the same thing as the alias, with one difference: the repo's own `.env.local` (master keys included) reaches the child. Use `bun run cli` only for the quickie demo.

## Set up a new project

1. Create the project. Use the dashboard, or on the API host:

```sh
bun run admin create-project --org <your-org> --slug my-app --name "My App"
```

2. Add secrets in the dashboard (paste a `.env` to import many), or from the CLI:

```sh
quickie set DATABASE_URL -p my-app -e dev           # hidden prompt
quickie import .env.example -p my-app -e dev         # existing keys skipped; add --overwrite to replace
```

3. Log in once per machine with a token from the dashboard Tokens page:

```sh
quickie login --api https://api.example.com          # paste the qkt_ token at the hidden prompt
```

4. In your app's repo, pin the target:

```sh
cd ~/code/my-app
quickie init -p my-app -e dev                        # writes .quickie.json: api, org, project, environment
```

Optional: add `"required": ["DATABASE_URL"]` to `.quickie.json`. `quickie run` then exits 1 and names any listed key that is missing.

Then pick a consumption shape below.

## Shape A: `quickie run` (recommended for local dev)

```sh
quickie run -- bun run dev
quickie run -p my-app -e staging -- node server.js
quickie run --command 'npm run migrate && npm start'  # needs a shell
```

What the child process gets:
- Your current environment, minus `QUICKIE_TOKEN`, with every quickie value set on top.
- quickie wins over the shell. Keys it overrides are named on stderr (`quickie: overriding PORT from shell`), never their values.
- `--preserve-env` keeps every var already in your shell; `--preserve-env=PORT,DEBUG` keeps only those.
- No shell unless you use `--command`. The exit code is the child's.

Values never touch disk in plaintext. Repeat runs use an encrypted cache whose key lives in your OS keychain (macOS Keychain, or libsecret on Linux):
- Within 60 s (`QUICKIE_CACHE_TTL`) a run makes no request. After that it revalidates with an ETag; a 304 is cheap and is not audited.
- If the API is down, `dev` and `staging` runs fall back to the last verified values for up to 72 h (`QUICKIE_CACHE_MAX_STALE`), with a `WARNING API unreachable` line. Pass `--no-stale` to fail instead, or `--refresh` to force a live fetch.
- Environments named `prod`, `production` or `prod-*` always revalidate and exit 5 if the API cannot be reached. There is no override.
- No keychain means no cache: every run is online-only, and nothing is ever written in plaintext.

Most frameworks do not override variables already in the environment when they load `.env` files. That is true of Next.js (`@next/env`) and Bun. So a leftover `.env.local` in your app loses to quickie values under `quickie run`.

## Shape B: a file (opt-in)

```sh
quickie pull -o .env.local                          # dotenv, the default format
quickie pull --format shell -o .quickie.env.sh
quickie pull --format json -o secrets.json
quickie pull --format json | jq .                   # stdout only when piped
```

- Always fetches fresh. Never uses or updates the cache.
- Writes via a temp file with mode 0600, then renames it into place.
- Inside a git repo, refuses (exit 1) if the target is not gitignored. `--add-gitignore` appends it to the repo root `.gitignore`.
- Refuses to overwrite a file it did not generate unless you pass `--force`. Refuses to print to a terminal (exit 2).
- `dotenv` writes `KEY="value"` with `\n` and `\$` escaped, in a form `@next/env` reads back exactly. Values containing `"` or `\` are refused; use `run` or `--format json`.
- `shell` writes `export KEY='value'`. `json` writes a flat object.

Acceptable: a tool that only reads a file, a short-lived container build, or an offline laptop session you are about to delete. Not acceptable: anything that gets committed, synced (Dropbox, iCloud), baked into an image, or left around after you are done. A pulled file never refreshes and survives token revocation.

## Shape C: CI/CD

In CI, configure quickie with env vars only. Nothing needs `login` or `.quickie.json`:

| var | value |
|---|---|
| `QUICKIE_API_URL` | your API base URL |
| `QUICKIE_TOKEN` | a per-environment token from the CI secret store |
| `QUICKIE_ORG` | your org slug (skips a `/v1/me` lookup) |
| `QUICKIE_PROJECT`, `QUICKIE_ENV` | target |
| `QUICKIE_NO_CACHE` | `1`: no keychain probe, no cache files |

Create one read-only token per project and environment, with an expiry:

```sh
quickie token create --name ci-my-app-prod -p my-app -e prod --read-only --expires-days 90
```

The token goes to stdout once; the metadata goes to stderr. Creating tokens needs a dashboard session or a write token with no project/env restriction.

GitHub Actions:

```yaml
jobs:
  deploy:
    runs-on: ubuntu-latest
    env:
      QUICKIE_API_URL: https://api.example.com
      QUICKIE_TOKEN: ${{ secrets.QUICKIE_TOKEN_PROD }}
      QUICKIE_ORG: personal-ab12
      QUICKIE_PROJECT: my-app
      QUICKIE_ENV: prod
      QUICKIE_NO_CACHE: "1"
    steps:
      - uses: actions/checkout@v4
      - uses: actions/checkout@v4
        with:
          repository: <owner>/quickie        # private repo: also pass a token with read access
          path: .quickie-cli
      - uses: oven-sh/setup-bun@v2
      - run: bun install --frozen-lockfile
        working-directory: .quickie-cli
      - run: bun --no-env-file .quickie-cli/apps/cli/src/index.ts run -- ./scripts/deploy.sh
```

Any other CI or shell (assumes the alias):

```sh
export QUICKIE_API_URL=https://api.example.com
export QUICKIE_TOKEN="$CI_QUICKIE_TOKEN_STAGING"
export QUICKIE_ORG=personal-ab12 QUICKIE_PROJECT=my-app QUICKIE_ENV=staging
quickie run --no-cache -- ./scripts/deploy.sh
```

Rules for jobs:
- Do not use `quickie get` in a job. It prints the value to stdout, where it lands in the job log, and each call is audited as a single reveal. Use `run` and let the child read its environment.
- CI log masking only covers values the CI knows are secret. Values injected by quickie are not masked, so never echo them, `printenv`, or dump `process.env`.
- Each 200 export writes a `secrets.export` audit row with the token name and `qkt_` prefix. Name tokens after the pipeline so the log reads clearly.
- A prod job fails closed: API down = exit 5, before your command starts.
- Rotate: create the new token, update the CI secret, then revoke the old one. Revocation applies on the next request.

```sh
quickie token ls                                     # id, prefix, name, scope, restriction, last used, status
quickie token revoke <ID>
```

Not built yet: OIDC or any other short-lived CI identity. CI uses long-lived API tokens, so keep them read-only, env-restricted and expiring.

## Framework recipes

Next.js:

```sh
quickie run -- next dev
quickie run -e prod -- next start                    # self-hosted production
```

- Read secrets on the server at request time (route handlers, server components, server actions).
- Anything referenced as `NEXT_PUBLIC_*` is copied into the client bundle at `next build` and is public. Never store a secret under a `NEXT_PUBLIC_` name. A page that is statically rendered during `next build` can also bake a server-side value into its HTML. Keep pages that read secrets dynamic.
- quickie does not push values to Vercel. For a Vercel deployment, set the values in Vercel's env settings yourself.

Node or Bun servers:

```sh
quickie run -- node dist/server.js
quickie run -- bun run src/index.ts
```

Docker:

```sh
quickie run -- docker run --rm -e DATABASE_URL -e STRIPE_SECRET_KEY my-image
quickie run -- docker compose up                     # list keys under environment: with no value
```

`-e NAME` with no value, and Compose `environment: [NAME]`, copy the value from the calling environment. That environment is the one `quickie run` built, so no file is involved. Avoid `docker run --env-file` with `pull` output: Docker reads env-file values literally, so the quotes in `KEY="value"` become part of the value, and multi-line values break. Never `COPY` a pulled file into an image.

Monorepos: one quickie project per deployable. Put a `.quickie.json` in each app directory; the lookup walks up from the current directory and stops at the directory containing `.git`. Run quickie per app (`cd apps/api && quickie run -- bun run dev`), not once around a task runner that starts every app with one project's values.

Two apps, one shared key: copy it into each project. Use the dashboard's copy-from-project, or:

```sh
quickie get STRIPE_SECRET_KEY -p app-a -e prod | quickie set STRIPE_SECRET_KEY -p app-b -e prod
```

The `get` is audited as a reveal. When you rotate the key, update every copy.

## Several hosts or accounts

- Credentials keep one token per API URL. `quickie login --api <url>` for each host.
- With two or more hosts logged in, every command needs `--api`, `QUICKIE_API_URL`, or the `api` field in `.quickie.json` (`init` writes it). Otherwise it exits 2 with `more than one API host is logged in`.
- Local API against a hosted one: `quickie run --api http://localhost:8787 -p my-app -e dev -- bun run dev`.
- Two accounts on the same host: give each its own config dir. That separates credentials, cache files and the keychain item.

```sh
QUICKIE_CONFIG_DIR=~/.config/quickie-work quickie login --api https://api.example.com
QUICKIE_CONFIG_DIR=~/.config/quickie-work quickie run -- bun run dev
```

- `quickie whoami` prints the user, org, token restriction, API URL and resolved project/env.

## Troubleshooting

| symptom | cause and fix |
|---|---|
| macOS asks "security wants to access..." | The cache key item was created before the CLI added `-T /usr/bin/security` to its ACL. Run `quickie cache clear` once; the next `run` recreates it. Over SSH with a locked keychain the probe times out after 2 s and the cache turns off. |
| `no OS keychain available; cache and offline use disabled` | No macOS Keychain, no `secret-tool`, or `DBUS_SESSION_BUS_ADDRESS` unset on Linux. Runs still work online. After a failed probe, `<config dir>/cache/.nokeychain` stops retries for 1 h; `quickie cache clear` removes it. |
| `Too many requests. (rate_limited)`, exit 1 | 600 requests/min per token, or 30 failed token attempts/min per IP. Check for a loop calling `quickie` per request; wait `Retry-After` seconds. |
| `Invalid or expired token. (unauthenticated)`, exit 3 | Token revoked, expired, or its user disabled. Create a new token and `quickie login` again (or update `QUICKIE_TOKEN`). A `run` that gets the 401 deletes that token's cache. |
| `not logged in to <url>`, exit 3 | No credentials for that API URL and no `QUICKIE_TOKEN`. |
| `API unreachable (The API cannot decrypt secrets...)` | The API is in locked mode (`kek_unavailable`): the server's master key does not match the DB. Operator problem; `/healthz` shows `kek:false`. Non-prod runs may continue from cache with a warning. |
| `refusing to run ... without a live check (prod never uses cached secrets)`, exit 5 | API unreachable or 5xx on a prod env. By design; fix the API. |
| `API unreachable (...)`, exit 4 | Non-prod, API down, and no cache entry from the last 72 h (or `--no-stale`, `--refresh`, `--no-cache`). |
| `not found: check the org, project and environment`, exit 1 | Wrong slug, deleted project, wrong org (`--org`, `QUICKIE_ORG`, `.quickie.json`), or a token restricted to a different project or env. Restriction mismatches return 404, not 403. Check `quickie whoami`. |
| 412 `precondition_failed` | `quickie set` never sends `If-Match` (last write wins), so it never hits this. The dashboard's create-only add sends `If-Match: "0"` and gets 412 when the key already exists; edit it instead. A batch with `createOnly` gets 409. |
| `is not gitignored` on `pull`, exit 1 | Add the path to `.gitignore` or pass `--add-gitignore`. |
| `cannot serialize KEY as dotenv` | The value contains `"` or `\`. Use `quickie run` or `--format json`. |
| `credentials.json is readable by other users`, exit 2 | `chmod 600` the file named in the message. |
| `required keys missing from ...`, exit 1 | A key in `.quickie.json` `required` is not set in that env. |

Exit codes: 0 ok, 1 general, 2 usage/config, 3 auth, 4 API unreachable (non-prod), 5 API unreachable (prod), 127 command not found, otherwise the child's code. Details in [ARCHITECTURE.md](ARCHITECTURE.md#73-exit-codes).

## Security notes

- `.quickie.json` holds no secrets: `api`, `org`, `project`, `environment`, optional `required`. `init` suggests committing it, which suits a solo repo with one hosted API. If the API URL or org differs between machines (local API, a second account), do not commit it. Gitignore it and use `--api`/`QUICKIE_*` vars instead.
- Never commit, sync or bake in a pulled file. Prefer `run`.
- Never log the environment of a process started by `quickie run`.
- A leaked value: rotate it at the provider first, then `quickie set KEY`. Other machines pick up the change at their next revalidation, within 60 s. `quickie run --refresh` forces it now.
- A leaked token: `quickie token revoke <ID>`. It fails on its next request. Prod runs are cut off at once. Dev/staging values already cached on that machine stay readable for up to 60 s online, or up to 72 h if that machine is offline. Rotate any value you think was exposed.
- Review tokens with `quickie token ls` (needs a write token with no restriction) or the dashboard Tokens page: last used time, last IP, expiry. Revoke what you do not recognise.
- `quickie logout` revokes the token on the server by default. `--keep-token` only removes it locally.
- Pass values by prompt or stdin (`quickie set KEY`), not as `KEY=VALUE` arguments, which end up in shell history and `ps`.
