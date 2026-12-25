![The hush logo beside an astronaut with a finger on their lips](apps/web/public/email/banner-v1.png)

# hush

A secrets manager for developers. Keep the environment variables of all your projects in one place, see which ones are missing where, and hand them to your app without a `.env` file:

```sh
hush run -- npm run dev
```

The values go into the memory of the process you start. Nothing is written to disk.

- **Dashboard** to add, compare, import and undo changes to secrets across `dev`, `staging`, `prod` and any environment you add.
- **Command line** for macOS and Linux: run an app, write a file, use it in CI, keep working offline with an encrypted cache.
- **Tokens** limited to one project, one environment and reading only, that expire. An hour is enough for a quick job.
- **Log** of every opened secret, export, change and sign-in.
- **Vercel** sync, optional.

## Try it

Hosted hush is at [hush.offspace.studio](https://hush.offspace.studio). Install the command (Node.js 20 or newer):

```sh
curl -fsSL https://hush.offspace.studio/install | sh
hush up                    # in your project: signs you in through the browser, brings in its .env files
hush run -- npm run dev
```

`hush scan ~/code` does the same for every project in a folder. [Using hush from your apps](docs/INTEGRATION.md) covers files, CI, Docker and frameworks.

## How it protects your secrets

- Each value is encrypted with its own key. That key is locked by a key for the environment, and that one by a master key kept outside the database, in Google Cloud KMS if you use it. A copy of the database alone opens nothing.
- The dashboard asks who you are before it shows a value. Values you open or save there are encrypted in your browser tab, so the web server and its logs never see them.
- Sign-in supports passkeys and authenticator apps. Unusual sign-ins and token use send an email.

**What it does not do:** hush is not end-to-end encrypted. The API has to unlock a value to give it to you, so you trust whoever runs that server. Names of projects and keys are not encrypted. [ARCHITECTURE.md](docs/ARCHITECTURE.md) has the details, [SECURITY.md](SECURITY.md) says how to report a problem.

## Run your own copy

You need a server for the API with a disk that stays, a host for the dashboard, and HTTPS in front of both. The API must run as one single process, because it keeps its data in one SQLite file.

**1. Settings.** Build the image, make a master key and put it in a file called `hush.env`:

```sh
docker build -t hush-api .
docker run --rm --entrypoint bun hush-api apps/api/src/admin.ts gen-key --id k1
```

```sh
HUSH_MASTER_KEYS=k1:...                    # the line printed above
HUSH_PROXY_SECRET=...                      # openssl rand -base64 32
BETTER_AUTH_SECRET=...                     # openssl rand -base64 32
HUSH_UI_ORIGIN=https://hush.example.com    # where the dashboard will be
```

Keep a copy of the master key somewhere safe. Without it nobody can open your secrets, and that includes you.

**2. First account.** This also creates the database. The API refuses to start without one, so that a missing disk never looks like an empty vault. `NODE_ENV=development` is only for this one command.

```sh
docker run --rm -it --env-file hush.env -e NODE_ENV=development -v hush:/data \
  hush-api bun apps/api/src/admin.ts create-user --email you@example.com
```

**3. API.** Then put HTTPS in front of port 8787:

```sh
docker run -d --name hush --restart unless-stopped --env-file hush.env -v hush:/data -p 127.0.0.1:8787:8787 hush-api
```

**4. Dashboard.** Deploy `apps/web` to any host that runs Next.js, with these set for the build and at run time:

```sh
HUSH_API_URL=https://hush-api.example.com
HUSH_PROXY_SECRET=...                      # the same as for the API
HUSH_SITE_ORIGIN=https://hush.example.com  # where your install script downloads the command from
```

Put your own name and address in [site.ts](<apps/web/app/(marketing)/site.ts>). The privacy page, the terms and the footer use them. Read those pages before others sign up: they describe the hosted service.

**5. Command line.** Install it from your own dashboard, then name your API once: `hush login --api https://hush-api.example.com`.

Later admin commands run inside the container: `docker exec -it hush sh deploy/entrypoint.sh bun apps/api/src/admin.ts`, followed by the command. Public sign-up, email, GitHub, Google Cloud KMS, hourly backups and Vercel are off until you set them up: see [deployment](docs/ARCHITECTURE.md#8-deployment-secrets-backups). Set up backups before you rely on hush.

## Work on hush

| folder            | what                                        |
| ----------------- | ------------------------------------------- |
| `apps/api`        | API: Bun, Hono, SQLite, Better Auth         |
| `apps/web`        | dashboard: Next.js                          |
| `apps/cli`        | the `hush` command                          |
| `packages/shared` | rules and types used by all three           |
| `e2e`             | tests that use the whole thing in a browser |

[CONTRIBUTING.md](CONTRIBUTING.md) explains the setup, the tests and what a good change looks like.

## Licence

[Functional Source License](LICENSE.md) (FSL-1.1-ALv2). You can read, change, use and self-host hush, also at work. You can't offer it, or something much like it, to others as a commercial product or service. Each version becomes Apache 2.0 two years after its release.
