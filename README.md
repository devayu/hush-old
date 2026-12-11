# quickie

Personal-first developer secrets manager. Create a project, add secrets per environment, then run `quickie run -- npm run dev` and the secrets are injected into the child process — never written to disk.

Bun workspaces monorepo: `apps/api` (Hono + SQLite + Better Auth), `apps/web` (Next.js dashboard), `apps/cli`, `packages/shared`.

## New dev, six commands

```sh
# 1. install
bun install

# 2. master key — copy the printed line into .env.local as QUICKIE_MASTER_KEYS=<line>
bun run admin gen-key --id k1

# 3. finish .env.local (repo root) from .env.example, then migrate
bun run db:migrate

# 4. create your account (password via hidden prompt)
bun run admin create-user --email me@x.dev --name Me

# 5. start the API and the dashboard
bun run dev:api      # http://localhost:8787
bun run dev:web      # http://localhost:3000

# 6. sign in at http://localhost:3000/login, then prove the pipeline
bun run cli run -p demo -e dev -- printenv HELLO
```

`.env.local` (repo root) needs: `QUICKIE_MASTER_KEYS`, `QUICKIE_PROXY_SECRET`, `BETTER_AUTH_SECRET` (32 random bytes base64), `QUICKIE_UI_ORIGIN=http://localhost:3000`, `QUICKIE_DB_PATH=./data/quickie.db`, `QUICKIE_SIGNUP=first-user`. `apps/web/.env.local` needs `QUICKIE_API_URL=http://localhost:8787` and the same `QUICKIE_PROXY_SECRET`. Both files are gitignored; see the two `.env.example` files.

## Scripts

| command               | what                                                                         |
| --------------------- | ---------------------------------------------------------------------------- |
| `bun run dev:api`     | API with hot reload on :8787                                                 |
| `bun run dev:web`     | dashboard on :3000                                                           |
| `bun run db:migrate`  | apply Drizzle migrations                                                     |
| `bun run db:generate` | generate a migration from `apps/api/src/db/schema.ts`                        |
| `bun run admin`       | `gen-key` / `create-user` / `create-project` / `set-secret` / `create-token` |
| `bun run cli`         | `login` / `init` / `run`                                                     |
| `bun test`            | all tests                                                                    |
| `bun run check`       | biome + `tsc -b`                                                             |
