# AGENTS.md — hush Repository Guide

## Repo Layout

- `apps/api`: Hono + Bun + SQLite (`bun:sqlite`) secrets API, Better Auth session/token auth, XChaCha20-Poly1305 envelope crypto (`@noble/ciphers`), audit log.
- `apps/cli`: `hush` CLI (`run`, `pull`, `ls`, `set`, `rm`, `import`, `login`, `token`, encrypted OS-keychain cache `HSC1`).
- `apps/web`: Next.js 16 (App Router, Turbopack, Tailwind CSS v4, Radix UI) dashboard: `/login`, `/[org]` (`?setup` for the guided setup), `/[org]/[project]`, `/[org]/[project]/[env]`, `/[org]/tokens`, `/[org]/vercel`, `/[org]/audit`, and `/_design` in development.
- `packages/shared`: Shared Zod schemas, dotenv parser/serializer, key/slug validation, API response types.
- `docs/`: `PLAN.md` (spec), `DESIGN.md` (shipped UI design system), `ARCHITECTURE.md`, `INTEGRATION.md`, `HARDENING.md`.

## UI Design Rules (`apps/web`)

Read [docs/DESIGN.md](docs/DESIGN.md) before changing UI files, and see the shipped components live at `/_design` (development only). Build pages from `Page`, `PageHeader`, `Pane` and `SearchField` in `components/q`, with the `control`, `row`, `bar` and `pane` sizes. Key invariants:

1. **Zero border-radius (`0px`) everywhere.** Do not introduce `rounded-sm/md/lg/xl/full` or `rounded-[...]`.
2. **Protruding architectural drafting lines.** Outer frames use `ViewfinderFrame` / `.optical-pane` / `.draft-frame`; primary/secondary/destructive buttons use `Button` (`.draft-btn`). Never put `overflow-hidden` directly on `.optical-pane`, `.draft-frame`, or `.draft-btn` (clip on an inner child wrapper instead). Keep `gap-4` between adjacent drafting buttons so protruding tips do not collide.
3. **No nested bordered containers.** Put borderless `.reading-plate` directly inside a flush `ViewfinderFrame` (`p-0`), and keep filter toolbars open above tables rather than wrapping them inside another frame.
4. **Single-layer glass only.** Never nest a second `backdrop-filter` element inside `.optical-pane`. Sticky table headers and sticky matrix keys must remain opaque `bg-surface`.
5. **Typography roles.** Body UI uses Fontshare `General Sans` (`--font-sans`), code/keys/values use `IBM Plex Mono` (`--font-mono`), and display/telemetry uses `Departure Mono` (`--font-pixel`) strictly at exact `11px`, `22px`, or `33px` roles (`.type-pixel-11/22/33`).
6. **Table row accent safety.** Never attach `::before` directly to `<tr>`; `.draft-row` on `<tr>` targets `tr.draft-row > :first-child::before` so CSS table columns never shift.
7. **Security invariants.** Fixed-width `112px` (`w-28`) Bayer veils for masked secrets; zero dither behind text or revealed values; opaque `bg-revealed` plate with `30s` auto-hide + `Esc` + `visibilitychange` hide; write-only edits; no secrets in URLs, titles, console, or RSC payloads.
8. **Copy discipline.** Plain, direct developer copy. Do not use em dashes (`U+2014`) in UI copy or docs.

## Debugging and Verifying

- Bug reported? Run `bun run e2e` first, then read [e2e/README.md](./e2e/README.md): it maps symptoms to test files. If everything passes, write a test that shows the bug before fixing it.
- A change is done when `bun run e2e` is green. New behaviour comes with a test for the normal way and one for the way it breaks.
- CI (`.github/workflows/ci.yml`) runs all of this on every push. When a test fails there, download its `e2e-results` file and open the `trace.md` of that test.
- Never make a failing test pass with a longer wait or a weaker check before you know the cause.

## Commands

- Typecheck + lint/format check: `bun run check` (`biome check . && tsc -b`)
- Auto-format: `bunx biome check --write .`
- Run full test suite: `bun test`
- End-to-end tests: `bun run e2e` (one file: `bun run e2e outage`)
- Build web app: `bun run --cwd apps/web build`
- Local API server (`:8787`): `bun run dev:api`
- Local web server (`:3000`, dev or built): `bun run dev:web` or `bun run --cwd apps/web start`
- Static UI audit: `python3 .agents/skills/genjutsu/_jutsu/design-audit/scripts/audit.py apps/web`

## Before Committing or Pushing

1. Run `bun run check` (zero biome or TypeScript errors).
2. Run `bun test` and `bun run e2e` (all tests green).
3. If `apps/web` changed, run `bun run --cwd apps/web build` and visually inspect both Light and Dark themes on desktop (`1440px`) and mobile (`390px`).
4. Never commit `.env.local`, `data/*.db`, or `.bunshin/`.
