# PRODUCT.md - hush

Canonical product context for the `hush` dashboard visual redesign. Facts only, sourced from the repository (`docs/PLAN.md`, `docs/DESIGN.md`, `docs/ARCHITECTURE.md`), harvested references (`.bunshin/harvest/`), and Gate 1 answers.

## Platform

- Web application dashboard paired with a self-hosted HTTP API (`apps/api`, Hono + SQLite + Better Auth) and local developer CLI (`apps/cli`, `hush run` / `pull` / `set` / `import`).
- Responsive across desktop (`1440px`, `1024px`), tablet (`768px`), and mobile (`375px`).

## Stack

- Next.js `16.5.1` (App Router, Turbopack), React `19.3.1`, TypeScript, Tailwind CSS `^4.3.5`, Radix UI `1.8.4`, `lucide-react`, `next-themes`, `sonner`.
- CSS, View Transitions and Web Animations for interface motion, with 2D canvases for the cobalt pixel field and curved visor reflection.

## Users

- Solo, hobbyist, and indie developers juggling 5 to 30+ active side projects (Next.js, Node, Bun) who want fast, trustworthy environment secret management without AWS/GCP Secrets Manager overhead.
- Small technical teams sharing self-hosted project environments.

## Product Purpose

- Answer "what secrets does this project need, and is every key set across dev, staging, and prod?" in under 5 seconds.
- Reveal, copy, rotate, import (`.env`), and audit environment secrets safely across six routes: `/login`, `/[org]`, `/[org]/[project]`, `/[org]/[project]/[env]`, `/[org]/tokens`, and `/[org]/audit`.

## Positioning

- Lightweight, self-hosted personal vault with cryptographic custody (XChaCha20-Poly1305 envelope encryption with identity-bound AAD, Better Auth sessions, scoped `hush_` API tokens).
- The dashboard pairs a cobalt masthead with cool reading surfaces, square corners and drafting lines that extend beyond controls.

## Operating Context

- Developers open `hush` in short, high-intent bursts (daylight laptop or late-night desk) to spot missing keys, copy a credential without exposing it on screen, paste a `.env` file, mint a scoped CI token, or inspect recent reveals/writes in the audit log.
- Keyboard-first power usage (`/`, `1-9`, `j/k`, `r`, `c`, `e`, `Esc`, matrix arrow navigation) coexists with mouse and touch workflows.

## Capabilities and Constraints

- All backend endpoints for projects, environments, secrets, versions/restore, batch import, copy-from, matrix, tokens, and cursor-paginated audit logs (`GET /v1/orgs/:org/audit`) are live.
- Out of scope (no backend support): cross-environment value-hash matching, staged batch commits, per-secret sealed/note flags, shared org-wide variables, server-side free-text audit search, SIEM streaming.
- Never invent customer names, testimonials, metrics, pricing, or fake security certifications.

## Brand Commitments

- The lowercase `hush` wordmark sits beside a pixel lock on a tilted white label.
- Use Departure Mono for display text and dithering for coverage bars and secret masks.
- Both Light and Dark themes are first-class citizens with full visual parity.

## Evidence on Hand

- The current reference, `IMG_1957.PNG`, pairs a cobalt pixel grid with white panels and a tilted wordmark.
- Previous attempt critique: `.bunshin/harvest/img/critique-prev-login.png` (stiff static diagonal stripe + disconnected opaque 0px card).
- The app icon in `apps/web/app/icon.svg` uses a white pixel lock on cobalt.
- Four research sweeps and synthesis: `.bunshin/research/synthesis.md`.

## Product Principles

1. **Zero compromise on secret safety:** fixed-width masked secret veils (no length leaks); never place dither or translucency behind readable secret values; edit remains write-only; reveal is deliberate, audited, and auto-hides after 30s, `Esc`, or tab hide; never auto-copy values across environments.
2. **Readability:** keep texture on the background and illustrations. Give data and controls solid surfaces.
3. **Speed over ceremony:** inline creation panels, copy-without-reveal, missing-first matrix sorting, and keyboard shortcuts stay instant.
4. **Honest states:** degraded API, locked KEK, rate-limit countdowns, version conflicts (`412`), and empty states communicate clearly with concrete next actions.

## Accessibility and Inclusion

- Target WCAG AA contrast of at least 4.5:1 for body text and 3:1 for large text and essential control boundaries across both themes.
- Full support for `prefers-reduced-motion: reduce` (shader freezes to a balanced still frame; motion degrades to opacity-only), `prefers-reduced-transparency: reduce`, and `prefers-contrast: more`.
- Visible keyboard focus on every interactive element, native table/grid semantics (`role="grid"` roving tabindex), and `>=44px` touch targets on mobile.
