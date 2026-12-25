# Using hush from your apps

How to get secrets from hush into your other projects: local dev, files, CI and common frameworks. For internals see [ARCHITECTURE.md](ARCHITECTURE.md).

## Mental model

- A project is one app or deployable (`my-api`, `my-site`).
- An environment is one copy of its config: every project starts with `dev`, `staging`, `prod`; you can add more.
- A key is one env var name: uppercase `A-Z 0-9 _`, not starting with `HUSH_`. Values are up to 64 KiB.
- Projects do not inherit from each other. A key that several apps need can be a shared key: kept once, linked by hand in each environment that uses it.
- `hush run` puts values into a child process's environment. Nothing is written to disk unless you ask for a file.

## Getting the `hush` command

```sh
curl -fsSL https://hush.offspace.studio/install | sh
hush --version
```

Needs macOS or Linux and Node.js 20 or newer. On Windows, use WSL. The command goes to `~/.local/bin/hush`. If your terminal can't find it, the script prints the line to add to your shell profile. Run the script again to update.

The command talks to hosted hush. For your own copy, name its API once with `hush login --api https://api.example.com`.

To work on hush itself, run `apps/cli/bin/hush` from a checkout. Use that launcher, not `bun .../src/index.ts`: Bun runs any script that a `bunfig.toml` in the current directory lists under `preload`, and loads `.env` files from there. The launcher turns both off. `bun run cli` also passes the repo's own `.env.local` (master keys included) to the child, so use it only for the hush demo.

## Set up a new project

In the folder of the project:

```sh
hush up
```

It signs you in through the browser when needed: check that the page shows the code from your terminal, then approve. Then it

- names the project after your git remote, `package.json` or the folder (`-p` picks another name);
- finds env files: `.env`, `.env.development`, `.env.local` go to `dev`, `.env.staging` to `staging`, `.env.production` to `prod`. When two files disagree, it asks;
- saves the values, reads them back and compares;
- writes `.hush.json`, which holds no secrets. Commit it. Names in `.env.example` that have a value become `required`, so `hush run` stops when one is missing;
- adds env files to `.gitignore`, and warns when one is in git's history;
- offers to delete the files hush now has. The answer is no unless you say yes.

Run it again whenever you like. It adds what is new and never replaces a value without asking. On another computer, `hush up` in the same repo signs in and checks that you can open the project.

In a script, or for a coding agent: `hush up -y`. It takes the more specific file when two disagree, replaces nothing unless you add `--overwrite`, and never deletes a file.

`hush up` leaves out empty values, names hush can't keep, and `VERCEL_OIDC_TOKEN`, and says so. A value such as `postgres://$DB_HOST/app` is kept as written, because hush doesn't fill in other keys: replace it with the finished value.

The sign-in lasts 90 days and is kept in the system keychain. You can see and revoke it on the Tokens page. Over SSH, open the address it prints on any computer. To use an API token instead, run `hush login --token` and paste it at the hidden prompt.

By hand: make a project in the dashboard, then run `hush init -p my-app -e dev` in the repo and `hush set DATABASE_URL` for each key.

Then pick a consumption shape below.

## Bring in all your projects: `hush scan`

```sh
hush scan ~/code --dry-run     # look first; needs no account
hush scan ~/code
```

It lists every folder with env files, with the number of keys and never a value. Tick the projects you want; nothing is sent before that. When two or more projects have the same secret value, it offers to keep it once as a [shared key](#one-key-for-several-apps). The comparison happens on your computer.

- It skips `node_modules`, build folders, hidden folders and links.
- It never replaces a value in hush and never deletes a file. Run it again after adding a project.
- At an account limit it brings in what fits and names the rest.
- It warns when an env file is in git's history: make new keys for those.
- `-y` imports everything it lists, shared keys included; `--no-shared` keeps every project separate. An env file that came with a cloned repo and names one of your projects is left out: run `hush up` there.

## Before you deploy: `hush check`

```sh
hush check -e prod
```

It lists keys the code reads that the environment doesn't have, keys no file names, and values that look wrong, such as a test key in prod. It exits 1 when a key is missing, so it can stop a deploy in CI: give it a read-only token for that environment. A key with a default in the code (`process.env.PORT ?? 3000`) doesn't count as missing. It reads JavaScript and TypeScript, on your computer only.

## Shape A: `hush run` (recommended for local dev)

```sh
hush run -- bun run dev
hush run -p my-app -e staging -- node server.js
hush run --command 'npm run migrate && npm start'  # needs a shell
```

What the child process gets:
- Your current environment, minus `HUSH_TOKEN`, with every hush value set on top.
- hush wins over the shell. Keys it overrides are named on stderr (`hush: overriding PORT from shell`), never their values.
- `--preserve-env` keeps every var already in your shell; `--preserve-env=PORT,DEBUG` keeps only those.
- No shell unless you use `--command`. The exit code is the child's.

Values never touch disk in plaintext. Repeat runs use an encrypted cache whose key lives in your OS keychain (macOS Keychain, or libsecret on Linux):
- Within 60 s (`HUSH_CACHE_TTL`) a run makes no request. After that it revalidates with an ETag; a 304 is cheap and is audited as an unchanged export.
- If the API is down, `dev` and `staging` runs fall back to the last verified values for up to 72 h (`HUSH_CACHE_MAX_STALE`), with a `WARNING API unreachable` line. Pass `--no-stale` to fail instead, or `--refresh` to force a live fetch.
- Environments named `prod`, `production` or `prod-*` always revalidate and exit 5 if the API cannot be reached. There is no override.
- No keychain means no cache: every run is online-only, and nothing is ever written in plaintext.

Most frameworks do not override variables already in the environment when they load `.env` files. That is true of Next.js (`@next/env`) and Bun. So a leftover `.env.local` in your app loses to hush values under `hush run`.

## Shape B: a file (opt-in)

```sh
hush pull -o .env.local                          # dotenv, the default format
hush pull --format shell -o .hush.env.sh
hush pull --format json -o secrets.json
hush pull --format json | jq .                   # stdout only when piped
```

- Always fetches fresh. Never uses or updates the cache.
- Writes via a temp file with mode 0600, then renames it into place.
- Inside a git repo, refuses (exit 1) if the target is not gitignored. `--add-gitignore` appends it to the repo root `.gitignore`.
- Refuses to overwrite a file it did not generate unless you pass `--force`. Refuses to print to a terminal (exit 2).
- `dotenv` writes `KEY="value"` with `\n` and `\$` escaped, in a form `@next/env` reads back exactly. Values containing `"` or `\` are refused; use `run` or `--format json`.
- `shell` writes `export KEY='value'`. `json` writes a flat object.

Acceptable: a tool that only reads a file, a short-lived container build, or an offline laptop session you are about to delete. Not acceptable: anything that gets committed, synced (Dropbox, iCloud), baked into an image, or left around after you are done. A pulled file never refreshes and survives token revocation.

## Shape C: CI/CD

In CI, configure hush with env vars only. Nothing needs `login` or `.hush.json`:

| var | value |
|---|---|
| `HUSH_API_URL` | only for your own copy of hush. The CLI will not send `HUSH_TOKEN` to a host that only `.hush.json` names |
| `HUSH_TOKEN` | a per-environment token from the CI secret store |
| `HUSH_ORG` | your org slug (skips a `/v1/me` lookup) |
| `HUSH_PROJECT`, `HUSH_ENV` | target |
| `HUSH_NO_CACHE` | `1`: no keychain probe, no cache files |

Create one read-only token per project and environment. Tokens expire after 90 days unless you pass `--expires-hours`, `--expires-days` or `--no-expiry`. For a one-off job, use `--expires-hours 1`:

```sh
hush token create --name ci-my-app-prod -p my-app -e prod --read-only --expires-days 90
```

The token goes to stdout once; the metadata goes to stderr. Creating tokens needs a dashboard session (which asks for your authenticator code, or your password if you have no authenticator) or a write token with no project/env restriction.

GitHub Actions:

```yaml
jobs:
  deploy:
    runs-on: ubuntu-latest
    env:
      HUSH_TOKEN: ${{ secrets.HUSH_TOKEN_PROD }}
      HUSH_ORG: personal-ab12
      HUSH_PROJECT: my-app
      HUSH_ENV: prod
      HUSH_NO_CACHE: "1"
    steps:
      - uses: actions/checkout@v4
      - run: curl -fsSL https://hush.offspace.studio/install | sh
      - run: ~/.local/bin/hush run -- ./scripts/deploy.sh
```

Any other CI or shell:

```sh
export HUSH_TOKEN="$CI_HUSH_TOKEN_STAGING"
export HUSH_ORG=personal-ab12 HUSH_PROJECT=my-app HUSH_ENV=staging
hush run --no-cache -- ./scripts/deploy.sh
```

Rules for jobs:
- Do not use `hush get` in a job. It prints the value to stdout, where it lands in the job log, and each call is audited as a single reveal. Use `run` and let the child read its environment.
- CI log masking only covers values the CI knows are secret. Values injected by hush are not masked, so never echo them, `printenv`, or dump `process.env`.
- Each 200 export writes a `secrets.export` audit row with the token name and `hush_` prefix. Name tokens after the pipeline so the log reads clearly.
- A prod job fails closed: API down = exit 5, before your command starts.
- Rotate: create the new token, update the CI secret, then revoke the old one. Revocation applies on the next request.

```sh
hush token ls                                     # id, prefix, name, scope, restriction, last used, status
hush token revoke <ID>
```

Not built yet: OIDC or any other short-lived CI identity. CI uses long-lived API tokens, so keep them read-only, env-restricted and expiring.

## Framework recipes

Next.js:

```sh
hush run -- next dev
hush run -e prod -- next start                    # self-hosted production
```

- Read secrets on the server at request time (route handlers, server components, server actions).
- Anything referenced as `NEXT_PUBLIC_*` is copied into the client bundle at `next build` and is public. Never store a secret under a `NEXT_PUBLIC_` name. A page that is statically rendered during `next build` can also bake a server-side value into its HTML. Keep pages that read secrets dynamic.
- For a Vercel deployment, open **Vercel** in the dashboard and connect your team once. After that every change to a linked environment goes to Vercel by itself, and each new Vercel project gets a linked hush project. No token is needed.
  - `prod` feeds production and `staging` feeds preview. Development gets nothing unless you choose an environment for it.
  - Vercel applies new values to the next deployment. The first deployment of a new project runs before its secrets exist, so redeploy once after you add them. The dashboard offers **Redeploy** when production is behind.
  - A Vercel project whose name matches a hush project that already holds secrets is not linked by itself. Link it on the Vercel page, which first shows what would change.
  - Vercel won't let hush change a variable you added there yourself. The Vercel page names those. Delete them in Vercel and hush sends its own, within 10 minutes or when you press **Send everything again**. Do it before your next deploy, not during one.
  - Deleting a key in hush removes it from Vercel, if hush put it there. Unlinking or disconnecting leaves the variables in Vercel.
- To push by hand or from CI instead, use `hush push vercel`:

```sh
vercel link                                    # once, writes .vercel/project.json
export VERCEL_TOKEN=...                        # or leave unset and hush asks with a hidden prompt
hush push vercel -e prod --dry-run             # key names only, changes nothing
hush push vercel -e prod                       # asks before writing; -y in CI
vercel redeploy <deployment-url>               # Vercel applies env changes to new deployments only
```

`prod` goes to production, `staging` to preview, `dev` to development; use `--target` for anything else. Values are stored as Vercel sensitive variables, which cannot be read back. By default every key goes. To keep the others out of Vercel, list the ones it needs in `.hush.json`, or pass `--only KEY,KEY` once:

```json
"push": { "vercel": ["DATABASE_URL", "BETTER_AUTH_SECRET"] }
```

If a listed key is missing from hush, nothing is pushed and it exits 1. This command makes a copy: run it again after changing a secret in hush. It never deletes, so remove a retired key in Vercel yourself. A key that Vercel shares between several targets, or that an integration manages, is skipped with exit 1. hush records the push as a normal export.

Node or Bun servers:

```sh
hush run -- node dist/server.js
hush run -- bun run src/index.ts
```

Docker:

```sh
hush run -- docker run --rm -e DATABASE_URL -e STRIPE_SECRET_KEY my-image
hush run -- docker compose up                     # list keys under environment: with no value
```

`-e NAME` with no value, and Compose `environment: [NAME]`, copy the value from the calling environment. That environment is the one `hush run` built, so no file is involved. Avoid `docker run --env-file` with `pull` output: Docker reads env-file values literally, so the quotes in `KEY="value"` become part of the value, and multi-line values break. Never `COPY` a pulled file into an image.

Monorepos: one hush project per deployable. Put a `.hush.json` in each app directory; the lookup walks up from the current directory and stops at the directory containing `.git`. Run hush per app (`cd apps/api && hush run -- bun run dev`), not once around a task runner that starts every app with one project's values.

### One key for several apps

Open **Shared keys** in the dashboard, save the key once, then choose **Link projects** and tick the environments that get it. Or start from a project: choose **Use shared keys** in its menu, on the overview or in an environment. The name can differ per project. `hush scan` does the same for values your projects already have in common.

A change reaches every environment that uses it: the next `hush run`, and Vercel within about a minute. The page lists who uses a key and when an app last read it, so you know what to restart after replacing it. `hush set` refuses a linked key, because the change would reach other projects too. **Unlink** gives that project its own copy again. `hush ls` marks linked keys.

### A key that someone else has

A client or a colleague has the key and no hush account. Open the environment, choose **Ask someone for a key** in its menu, name the keys and send them the link. They paste the values and press Send. The keys land in that environment, `hush run` has them next time, and you get an email.

The link works once, for 7 days, and can only add the keys you named. It never shows what you have or replaces a value. Whoever has the link can use it, so send it to one person. Cancel it on the same page while you wait. An agent can't make these links: that needs the browser.

## Several hosts or accounts

- One sign-in is kept per API URL. Signing in again revokes the one before it. `hush login --api <url>` for each host.
- With two or more hosts logged in, every command needs `--api`, `HUSH_API_URL`, or the `api` field in `.hush.json` (`init` writes it). Otherwise it exits 2 with `more than one API host is logged in`.
- Local API against a hosted one: `hush run --api http://localhost:8787 -p my-app -e dev -- bun run dev`.
- Two accounts on the same host: give each its own config dir. That separates credentials, cache files and the keychain item.

```sh
HUSH_CONFIG_DIR=~/.config/hush-work hush login --api https://api.example.com
HUSH_CONFIG_DIR=~/.config/hush-work hush run -- bun run dev
```

- `hush whoami` prints the user, org, token restriction, API URL and resolved project/env.

## Troubleshooting

| symptom | cause and fix |
|---|---|
| macOS asks "security wants to access..." | The cache key item was created before the CLI added `-T /usr/bin/security` to its ACL. Run `hush cache clear` once; the next `run` recreates it. Over SSH with a locked keychain the probe times out after 2 s and the cache turns off. |
| `no OS keychain available; cache and offline use disabled` | No macOS Keychain, no `secret-tool`, or `DBUS_SESSION_BUS_ADDRESS` unset on Linux. Runs still work online. After a failed probe, `<config dir>/cache/.nokeychain` stops retries for 1 h; `hush cache clear` removes it. |
| `Too many requests. (rate_limited)`, exit 1 | 600 requests/min per token, or 30 failed token attempts/min per IP. Check for a loop calling `hush` per request; wait `Retry-After` seconds. |
| `Invalid or expired token. (unauthenticated)`, exit 3 | Token revoked, expired, or its user disabled. Run `hush login` again, or make a new token and update `HUSH_TOKEN`. A `run` that gets the 401 deletes that token's cache. |
| `not logged in to <url>`, exit 3 | No credentials for that API URL and no `HUSH_TOKEN`. |
| `API unreachable (The API cannot decrypt secrets...)` | The API is in locked mode (`kek_unavailable`): the server's master key does not match the DB. Operator problem; `/healthz` shows `kek:false`. Non-prod runs may continue from cache with a warning. |
| `refusing to run ... without a live check (prod never uses cached secrets)`, exit 5 | API unreachable or 5xx on a prod env. By design; fix the API. |
| `API unreachable (...)`, exit 4 | Non-prod, API down, and no cache entry from the last 72 h (or `--no-stale`, `--refresh`, `--no-cache`). |
| `not found: check the org, project and environment`, exit 1 | Wrong slug, deleted project, wrong org (`--org`, `HUSH_ORG`, `.hush.json`), or a token restricted to a different project or env. Restriction mismatches return 404, not 403. Check `hush whoami`. |
| 412 `precondition_failed` | `hush set` never sends `If-Match` (last write wins), so it never hits this. The dashboard's create-only add sends `If-Match: "0"` and gets 412 when the key already exists; edit it instead. A batch with `createOnly` gets 409. |
| `is not gitignored` on `pull`, exit 1 | Add the path to `.gitignore` or pass `--add-gitignore`. |
| `cannot serialize KEY as dotenv` | The value contains `"` or `\`. Use `hush run` or `--format json`. |
| `credentials.json is readable by other users`, exit 2 | `chmod 600` the file named in the message. |
| `required keys missing from ...`, exit 1 | A key in `.hush.json` `required` is not set in that env. |

Exit codes: 0 ok, 1 general, 2 usage/config, 3 auth, 4 API unreachable (non-prod), 5 API unreachable (prod), 127 command not found, otherwise the child's code. Details in [ARCHITECTURE.md](ARCHITECTURE.md#73-exit-codes).

## Security notes

- `.hush.json` holds no secrets: `api`, `org`, `project`, `environment`, optional `required` and `push`. `init` suggests committing it, which suits a solo repo with one hosted API. If the API URL or org differs between machines (local API, a second account), do not commit it. Gitignore it and use `--api`/`HUSH_*` vars instead.
- Never commit, sync or bake in a pulled file. Prefer `run`.
- Never log the environment of a process started by `hush run`.
- A leaked value: rotate it at the provider first, then `hush set KEY`. Other machines pick up the change at their next revalidation, within 60 s. `hush run --refresh` forces it now.
- A leaked token: `hush token revoke <ID>`. It fails on its next request. Prod runs are cut off at once. Dev/staging values already cached on that machine stay readable for up to 60 s online, or up to 72 h if that machine is offline. Rotate any value you think was exposed.
- Review tokens with `hush token ls` (needs a write token with no restriction) or the dashboard Tokens page: last used time, last IP, expiry. Revoke what you do not recognise.
- Turn on an authenticator from the account menu. It protects the dashboard: sign-in, new tokens and password changes. It does not protect API tokens, which work on their own until they expire or you revoke them.
- If your account may be compromised, change your password in the dashboard with "Revoke my API tokens" ticked. A password change alone leaves tokens working. `admin set-password` revokes them by default.
- A write token limited to a project or environment can change secrets but cannot delete that project or environment.
- `hush logout` revokes the token on the server by default. `--keep-token` only removes it locally.
- Pass values by prompt or stdin (`hush set KEY`), not as `KEY=VALUE` arguments, which end up in shell history and `ps`.
