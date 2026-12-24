# hush

Personal-first developer secrets manager. Create a project, add secrets per environment, then run `hush run -- npm run dev` and the secrets are injected into the child process — never written to disk.

Bun workspaces monorepo: `apps/api` (Hono + SQLite + Better Auth), `apps/web` (Next.js dashboard), `apps/cli`, `packages/shared`.

Docs: [architecture reference](docs/ARCHITECTURE.md), [using hush from your apps](docs/INTEGRATION.md), [v1 spec](docs/PLAN.md).

## New dev setup

```sh
# 1. install
bun install

# 2. master key — copy the printed line into .env.local as HUSH_MASTER_KEYS=<line>
bun run admin gen-key --id k1

# 3. finish .env.local (repo root) from .env.example, then migrate
bun run db:migrate

# 4. create your account (password via hidden prompt)
bun run admin create-user --email me@x.dev --name Me

# 5. start the API and the dashboard
bun run dev:api      # http://localhost:8787
bun run dev:web      # http://localhost:3000

# 6. sign in at http://localhost:3000/login; seed a project, a secret and a CLI login
#    (<org> is the personal org slug printed by create-user)
bun run admin create-project --org <org> --slug demo
echo world | bun run admin set-secret --org <org> --project demo --env dev HELLO
bun run admin create-token --email me@x.dev --name laptop | bun run cli login --api http://localhost:8787

# 7. prove the pipeline
bun run cli run -p demo -e dev -- printenv HELLO
```

`bun run cli` loads the repo's `.env.local` into the CLI, so a `run` child sees the master keys too. That is fine for this demo. Outside it, use `apps/cli/bin/hush` (see [INTEGRATION.md](docs/INTEGRATION.md#getting-the-hush-command)).

`.env.local` (repo root) needs: `HUSH_MASTER_KEYS`, `HUSH_PROXY_SECRET`, `BETTER_AUTH_SECRET` (32 random bytes base64), `HUSH_UI_ORIGIN=http://localhost:3000`, `HUSH_DB_PATH=./data/hush.db`, `HUSH_SIGNUP=first-user`. `apps/web/.env.local` needs `HUSH_API_URL=http://localhost:8787` and the same `HUSH_PROXY_SECRET`. Both files are gitignored; see the two `.env.example` files. Email and GitHub sign-in are optional and off until their variables are set.

## Scripts

| command               | what                                                                                                                                   |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run dev:api`     | API with hot reload on :8787                                                                                                           |
| `bun run dev:web`     | dashboard on :3000                                                                                                                     |
| `bun run db:migrate`  | apply Drizzle migrations                                                                                                               |
| `bun run db:generate` | generate a migration from `apps/api/src/db/schema.ts`                                                                                  |
| `bun run admin`       | `gen-key` / `create-user` / `disable-user` / `set-password` / `reset-2fa` / `create-project` / `set-secret` / `create-token`           |
| `bun run cli`         | `login` `logout` `whoami` `init` `run` `pull` `push vercel` `ls` `get` `set` `rm` `import` `token` `cache clear`; `bun run cli --help` |
| `bun test`            | all tests                                                                                                                              |
| `bun run check`       | biome + `tsc -b`                                                                                                                       |
| `bun run e2e`         | builds the dashboard, then tests it in a browser together with the CLI and a throwaway API. See [e2e](./e2e/README.md)                 |
