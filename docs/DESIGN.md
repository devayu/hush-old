# hush dashboard - design brief
Companion to docs/PLAN.md. PLAN.md wins on routes, data and behaviour; this file wins on visual and interaction design.
Dark is the default theme; light is a real, verified v1 theme.
2026-12-11

Section 14 lists open items that docs/PLAN.md must resolve; until then implement the brief as written.

I used these skills: impeccable (operate mode and craft floor), better-interface, better-colors, better-typography, better-motion and better-writing. better-layout and better-ui weren't loaded; I applied the layout and surface rules through impeccable's operate reference. I ran every contrast ratio below through a script (OKLCH to sRGB, then the WCAG 2 formula). The repo has no web app yet, so there are no existing tokens to reuse. The only brand evidence is `assets/icon.svg`, which uses green `#16a34a`.

**Route note.** PLAN.md G2 wins over the routes in your request. Use `/login`, `/` (redirects to the org), `/[org]` (projects), `/[org]/[project]`, `/[org]/[project]/[env]`, `/[org]/tokens` and `/[org]/audit`.

# hush dashboard: design brief (pixel / dither / grid, dark-first)

## 0. Mode and direction
- **Mode:** operate. The user is one developer who comes back to answer "what does this project need, and is it set everywhere?" in one look, then changes a value and leaves. Success means finding a missing key in under 5 seconds and revealing or copying a value in 2 keystrokes.
- **Reference:** the 1-bit Macintosh system UI, used only for its two-tone palette, 1px hard edges, ordered dithering and inverted selection.
- **Anti-reference:** retro-game or CRT pastiche (Press Start 2P headings, scanlines, glow, green text on black). It turns a vault into a toy.
- **How the world gets in.** The theme contributes four things only: type for display text, palette, density, and one signature move. Navigation, controls and tables stay standard shadcn/Radix.
- **Signature move: dither as data.** Dither appears where it means something: masked values, missing environments, loading, the reveal-once frame. Everywhere else stays solid.
- **Prismatic caustic canvas (2026-12-12):** instead of a flat SaaS background or a repeating 32px grid, the viewport renders a slow, GPU-driven WebGL prismatic light shader (`PrismaticBackdrop`) — a curved diagonal shaft of refracted studio light (warm champagne-peach dispersion + pearlescent specular core) paired with a cool sapphire/periwinkle lower-right reflection and interleaved gradient noise dithering (zero 8-bit banding). Full intensity on `/login` (`variant="hero"`), calmed in the upper-left reading zone inside the app shell (`variant="ambient"`). Surfaces float on top with crisp 0px square geometry, satin translucency (`prism-panel`, `prism-card`, `bg-sidebar-glass`), and a 1px top specular hairline; secret wells (`--secret`, `--revealed`) and sticky headers stay solid opaque. The 2-green-shape accent budget still holds at rest.

## 1. Principles
1. Secrets are set in solid colour; texture never touches a value, input or row of data.
2. Every state has a shape and a word, never a colour alone (solid = set, hollow = missing, dithered = hidden or loading).
3. Reveal is one deliberate action, time-limited, recorded in the audit log, and never sent anywhere except the screen.
4. Every write names its target (the button says "Save to prod", never just "Save").
5. Colour and state change instantly; only things that open, close or enter move, and only for 100-280ms. The pixel moments step.

## 2. Tokens (`apps/web/app/globals.css`)
`next-themes` uses `attribute="class"` with default `dark`, `enableSystem`, and `disableTransitionOnChange`. Components use semantic tokens only; there are no hex literals in components. Neutrals are tinted toward hue 165; the accent is hue 150, taken from the icon.

**Accent: green, not zinc/slate, used as status only.** The icon already sets it (hue 150, desaturated to chroma 0.115). Green reads as "set and safe", and it is distinct from the red and amber states. **Primary is not green:** it is the inverted foreground (the 1-bit default button).

**No separate success colour.** "Set" and "done" use a solid `--foreground-2` square or a check. A second green within 15° would carry the same meaning twice.

**Accent budget.** Accent may appear only in: (1) the wordmark's 6×6 square (sidebar, rail "q", mobile top bar, /login); (2) the status light OK/slow square; (3) the focus ring (keyboard focus only); (4) copy confirm, the Check icon in `--accent-text` for 1500ms; (5) the reveal-once frame on /tokens. Per screen at rest: login 1, projects 2, matrix 2, workspace 2 (+1 transient), tokens 2 (+1 transient), audit 2. Elsewhere: primary buttons use `--primary`; active nav is `bg-hover text-foreground`; the active env tab underline is 2px `bg-foreground`; toggle on is `bg-hover text-foreground`, off `text-foreground-3`; a checked checkbox is `bg-foreground border-foreground` with the check in `text-background`; text links are `text-foreground underline decoration-frame underline-offset-2 hover:decoration-foreground`; the token "Active" mark is solid `bg-foreground-2`.

**Amber stays as a third state colour.** "Missing" and "revealed" need attention, but they are not danger. Putting them in red would dilute delete.

| token | dark | light | job |
|---|---|---|---|
| --background | #101412 | #f5f7f6 | main canvas (flat) |
| --sidebar | #0c0f0e | #eef1ef | sidebar and top bar (second neutral layer) |
| --surface | #161a18 | #ffffff | panels, tables, inputs |
| --elevated | #1d201e | #ffffff | menus, dialogs, toasts, popovers |
| --hover | #222524 | #eef1ef | row hover, ghost-button hover |
| --line | #2b2f2d | #dbdfdd | row separators (decorative, no contrast requirement) |
| --frame | #696d6b | #828885 | panel outlines, input borders (≥3:1 for UI components) |
| --grid | #151917 | #eaedeb | /login grid lines (1.05 / 1.10, quiet on purpose) |
| --dither | #404341 | #b4b9b6 | dither ink |
| --shadow-ink | #020202 | #121815 | hard shadow |
| --foreground | #eef1ef | #121815 | primary text |
| --foreground-2 | #b1b5b3 | #4d5551 | secondary text |
| --foreground-3 | #8f9391 | #636b67 | tertiary text (meta, timestamps, column headers) |
| --accent | #79c68a | #357a47 | wordmark square, status light OK, focus ring, reveal-once frame |
| --accent-text | #8ed09c | #306c40 | copy-confirm check |
| --primary | #eef1ef | #121815 | primary button fill (inverted foreground) |
| --primary-hover | #d3d8d5 | #2a312d | primary hover |
| --primary-foreground | #101412 | #ffffff | label on primary |
| --destructive | #d53136 | #c51d28 | destructive fill |
| --destructive-hover | #c2272d | #b00a1d | destructive fill hover |
| --destructive-text | #fb817a | #b71824 | destructive text and icons |
| --destructive-subtle | #3f1917 | #fdeeec | destructive plate |
| --warning | #f0b135 | #b77610 | warning shapes (hollow cells, degraded light) |
| --warning-text | #fac053 | #875814 | warning text |
| --warning-subtle | #332305 | #fef2d9 | warning plate |
| --secret | #0a0d0c | #f1f4f3 | recessed well behind a masked value |
| --revealed | #261b08 | #fef2d9 | solid plate behind a revealed value |
| --ring | = accent | = accent | focus outline |

Measured contrast, dark / light (all pass):
- **Foreground:** on background 16.33 / 16.72; surface 15.45 / 17.99; elevated 14.45 / 17.99; hover 13.60 / 15.8+.
- **Foreground-2:** on surface 8.48 / 7.68; elevated 7.93 / 7.68.
- **Foreground-3:** on background 5.97 / 5.10; surface 5.65 / 5.48; elevated 5.28 / 5.48; hover 4.97 / 4.82; sidebar 6.19 / 4.82; secret 6.27 / 4.95; revealed 5.43 / 4.94.
- **Foreground on plates:** secret 17.16 / 16.26; revealed 14.86 / 16.21; warning-subtle 13.35 / 16.21; destructive-subtle 13.55 / 15.95.
- **Accent:** accent on bg 9.07 / 4.85, sidebar 9.41 / 4.59, surface 8.58 / 5.22, elevated 8.03; accent-text on surface 9.75 / 6.28, elevated 9.12, bg — / 5.84.
- **Primary:** label on primary 16.33 / 17.99; on primary-hover 12.87 / 13.33.
- **Destructive:** white on destructive fill 4.86 / 5.87; on hover 5.80 / 7.22; destructive-text on surface 7.13 / 6.63; on destructive-subtle 6.25 / 5.87.
- **Warning text:** on surface 10.65 / 6.11; on warning-subtle 9.20 / 5.51; on revealed 10.24 / 5.51.
- **Non-text (3:1):** frame on background 3.54 / 3.36; frame on surface 3.35 / 3.61; accent on background 9.07 / 4.85; warning on surface 9.24 / 3.74; destructive on surface 3.62 / 5.87.

Contrast rules:
- **Dark is near-black (#101412), not #000.** Pure black with off-white text causes halation on OLED, and it leaves no room for the recessed `--secret` well below it.
- **Selection is inverted** (`::selection { background: var(--foreground); color: var(--background) }`, 16.3:1), the 1-bit idiom.
- **Ship a real light theme in v1.** The palette is two-tone, so the light theme is only token values; dither and grid inherit from the tokens. A daylight laptop is a real setting. Light is verified; dark is the default.
- **Hard edges carry structure.** Controls use --frame (>=3:1). Containers are a fill change plus --line; the --surface vs --background step carries the edge. `--frame` is for control edges (input, select, secondary button, checkbox, toggle group) and floating layers (menus, dialogs, sheets, tooltips, toasts, with the hard shadow). Panels, tables, matrix internals, the sidebar edge and the top bar use 1px `--line`.
- **Mapping to shadcn names.** In `@theme inline`, set `--color-primary` to `--primary`, `--color-muted-foreground` to `--foreground-3`, `--color-border` to `--line`, `--color-input` to `--frame`, `--color-popover` and `--color-card` to `--elevated` and `--surface`, and `--radius: 0px`.

## 3. Type
Three faces, all OFL licensed, all loaded through `app/fonts.ts`:
- **Pixel display:** Departure Mono 400, loaded with `next/font/local` from `app/fonts/DepartureMono-Regular.woff2`. Options: `variable: "--font-pixel"`, `display: "swap"`, `preload: true`, `adjustFontFallback: false`. Fallback stack: `"IBM Plex Mono", ui-monospace, monospace`.
- **UI sans:** IBM Plex Sans 400, 500 and 600, loaded with `next/font/google`. Options: `subsets: ["latin"]`, `variable: "--font-sans"`, `display: "swap"`. next/font generates a size-adjusted Arial fallback, so the swap causes no CLS.
- **Mono:** IBM Plex Mono 400 and 500, loaded the same way, with `--font-mono`. **Plex Mono:** its 0/O and 1/l/I are distinct by default, which matters for key names. Pairing it with Plex Sans keeps x-heights aligned.

**Departure Mono only at 22 or 33px.** It is drawn on an 11px grid, and only multiples of that render crisp; the app uses 2× and 3×.

**`.font-pixel` sets `-webkit-font-smoothing: none; font-synthesis: none`.** These are the only per-element smoothing overrides allowed. Antialiasing smears pixel stems, and the face ships one weight.

**Layout shift budget is zero.** Every pixel heading is one line: `white-space: nowrap`, `truncate`, and a fixed px line-height. Actions sit in a separate right-aligned flex slot, so a font swap cannot move anything vertically or push buttons.

| role | face | size / line-height | weight | tracking | used for |
|---|---|---|---|---|---|
| pixel-33 | Departure | 33 / 44 | 400 | 0 | page title, one per page |
| pixel-22 | Departure | 22 / 33 | 400 | 0 | wordmark, stat numbers, section headings, empty-state headlines |
| title | Plex Sans | 16 / 24 | 600 | 0 | panel and dialog titles |
| body | Plex Sans | 14 / 20 | 400 | 0 | default UI text |
| body-strong | Plex Sans | 14 / 20 | 500 | 0 | buttons, nav, emphasised cells |
| label | Plex Sans | 13 / 20 | 500 | 0 | form labels |
| caption | Plex Sans | 12 / 16 | 400 | 0 | helper text, meta |
| th | Plex Sans | 12 / 16, uppercase | 500 | 0.05em | table headers, in foreground-3 |
| mono | Plex Mono | 13 / 20 | 400 / 500 | 0 | keys (500), values, slugs, env names |
| mono-sm | Plex Mono | 12 / 16 | 400 | 0 | ids, IPs, token prefix, keyboard chips |
| mono-lg | Plex Mono | 14 / 20 | 500 | 0 | the one-time token string |

**Pixel face banned** for body copy, labels, buttons, inputs, table data, values, toasts, destructive dialogs, and anything under 22px. Keyboard-hint chips use mono-sm, not the pixel face, because your 14px floor overrides the chip allowance and Departure is only crisp at 11px.

Other type rules:
- All counts, timestamps, versions and IP columns use `tabular-nums`.
- Inputs use `text-base sm:text-sm`, including mono inputs (`text-base sm:text-[13px]`), to stop iOS zoom.
- Set `antialiased` once, on `<html>`.
- Use `text-wrap: balance` on empty-state headlines and `text-wrap: pretty` on helper paragraphs.
- Keys and values get `overflow-wrap: anywhere`.

## 4. Space, shape, density
- **Spacing scale:** 4, 8, 12, 16, 24, 32, 48, 64 (Tailwind 1, 2, 3, 4, 6, 8, 12, 16).
- **Page padding:** 32px at ≥1024, 24px at 768, 16px at <768.
- **Section gaps:** 32px between sections, 16px between a heading and its content.
- **Content width:** max 1152px (36 grid cells), left-aligned to the grid.
- **No rounded corners.** `--radius: 0`. **Even 2px radii antialias into a soft corner that contradicts the 1px grid.**
- **Borders:** always 1px.
- **Shadow:** only `--shadow-hard: 2px 2px 0 0 var(--shadow-ink)`, and only on floating layers (menus, popovers, dialogs, toasts, the login card). No blur, backdrop-filter or smooth gradients anywhere.
- **Focus (one treatment everywhere):** `outline: 2px solid var(--ring); outline-offset: 2px`.
- **Focus inside tables and the matrix:** `outline-offset: -2px`, so the outline doesn't overlap neighbours.
- **Focus on primary-filled buttons:** the 2px offset gap shows the canvas between the fill and the outline, so the ring stays visible.
- **Secrets table rows:** 40px on desktop, 13px mono, 12px horizontal cell padding.
  - **Use one density, no compact toggle.** 15 rows × 40px = 600px. Under a 196px header that fits an entire environment on a 1440×900 screen without scrolling, which is the scanning goal.
  - **Below 640px: 56px two-line rows**, which meet the touch target.
- **Audit rows:** 32px (scan-only, no inline actions). Day headers are 40px.
- **Matrix cells:** 40 × 96px minimum.

## 5. Dither, grid and pixel rules (`apps/web/app/dither.css`)
**Technique: tiny SVG tiles as `mask-image`, painted with `background-color: var(--dither)`.** I chose this over gradient tricks: one technique covers every Bayer level, the colour comes from tokens, there is no JS, no canvas and no re-render, and the mask composites on the GPU. The cost is zero extra DOM nodes; frames use `::before`.

Tiles, all with `shape-rendering='crispEdges'` and repeating:

| class | pattern | tile | mask-size |
|---|---|---|---|
| `.dither-50` | 2×2 checker: `<rect width='1' height='1'/><rect x='1' y='1' width='1' height='1'/>` | 2×2 | 2px 2px |
| `.dither-25` | one pixel at (0,0) | 2×2 | 2px 2px |
| `.dither-12` | 4×4 Bayer, cells with value < 2: (0,0), (2,2) | 4×4 | 4px 4px |
| `.dither-ramp` | 4×32 tile, four 8px bands at Bayer 8/16, 4/16, 2/16, 1/16 (matrix `0 8 2 10 / 12 4 14 6 / 3 11 1 9 / 15 7 13 5`; a cell is on if its value < k) | 4×32 | 4px 32px |

Dither rules:
- **Fractional screens:** `@media (min-resolution: 1.1dppx) and (max-resolution: 1.9dppx)` doubles every mask-size, which cuts moiré on 125% and 150% Windows scaling.
- **Density cap:** maximum 50% density, and the ink is always `--dither`. Exceptions:
  - The reveal-once frame uses `--accent`.
  - Hollow and missing marks use `--warning`, outline only.
- **Never put dither behind text.** Each glyph would land on two alternating luminances. Contrast then has to be measured against the worse of the two pixels, no checker can certify it, and 1px pattern cells beat against 1–2px stems and break the letterforms. Any dithered region that holds text puts a solid plate behind the text with at least 8px padding.
- **Allowed uses (complete list). Dither survives only where it is data or one-off ceremony:**
  - masked-value bar (`.dither-50`, muted ink);
  - skeleton blocks (`.dither-25`, static);
  - env-strip "behind" cell;
  - matrix "no access" 8px mark;
  - status light "key check failed";
  - reveal-once frame (accent ink);
  - the `.dither-ramp` band, only on `EmptyState` and the /login bottom edge.
  Nothing else.
- **Prismatic backdrop replaces `.grid-canvas`:** `components/q/prismatic-backdrop.tsx` renders a zero-dependency WebGL2/WebGL1 fragment shader fixed at `z-0` with a matching pure-CSS `.prism-fallback` underneath (zero SSR flash, automatic fallback on WebGL context loss). Freezes to a balanced hero still frame under `prefers-reduced-motion: reduce`, pauses when `document.hidden`, and disables under `forced-colors: active` and `prefers-contrast: more`.
- **Dither utilities:** `.dither-25`, `.dither-50`, `.dither-ramp`, `.dither-frame` stay exclusively data/ceremony (masked values, skeletons, behind cells, no-access marks, reveal-once frame, empty-state bands).

## 6. Shell
- **Desktop (≥1024px):** 240px sticky sidebar on `--sidebar` with a 1px `--line` right edge, holding these sections:
  1. The wordmark "hush" in pixel-22, followed by the 6×6 accent square (`ml-1 inline-block size-1.5 align-baseline`).
  2. The org, no borders, padding 8px 16px: name in body-strong (for example "Personal"), slug in mono-sm foreground-3.
  3. Nav: Projects, Tokens, Audit log (ScrollText). Items are `type-body` 400 at 32px; inactive `--foreground-2`; the active item is `bg-hover text-foreground` with `aria-current="page"`. Lucide icons at 16px, stroke 1.5.
  4. "Projects": up to 8 projects as links in mono.
  5. A pinned footer (`border-t border-line`) with the API status and the user menu.
- **Main area:** scrolls; flat `--background`, no grid.
- **768–1023px:** the sidebar becomes a 56px icon rail with Tooltips. The wordmark becomes a 22px "q" in the pixel face, with the accent square.
- **Below 768px:** a 48px top bar (`border-b border-line`; wordmark, status light, menu button) opens a left Sheet holding the full sidebar.
- **User menu** (DropdownMenu), labelled with name and email:
  - Theme: Dark, Light, System (radio items).
  - Keyboard shortcuts (`?`).
  - Sign out.
- **API status:** an 8×8 square light plus a caption. A Next route handler `app/api/health/route.ts` fetches `${HUSH_API_URL}/healthz` with a 3s timeout and returns `{status, latencyMs, version}`. The client polls it every 30s while the tab is visible, and immediately after any failed action.

| state | light | caption |
|---|---|---|
| OK | solid accent | `API · 84 ms` |
| Slow | solid accent | `API slow · 1.8 s` (latency over 1500ms) |
| Key check failed | 50% dither, warning ink | `API can't decrypt` |
| Unreachable | 1px hollow, destructive | `API unreachable` |

The light never pulses. The caption text carries the state.

**Degraded mode.** In `(app)/layout.tsx`, wrap `apiFetch('/v1/me')` so a network error or 5xx renders the shell anyway:
- The org reads "Unavailable" and the project list is hidden.
- A sticky banner sits at the top of the main area: a solid `--warning-subtle` plate, 1px `--warning` frame, body text, and a "Retry now" button.
- Each route segment's `error.tsx` renders an "API unreachable" panel inside the shell. Never a white screen.
- A 401 still redirects to `/login`.

## 7. Screens
pixel-33 title left, actions right, 24px, then content. No rule. The title row is 44px tall and holds the only pixel-33 on the page.

**Section rhythm:** 32px between sections, 12px from a label or toolbar to its content; page padding unchanged.

**`/login`.** Full-bleed `<PrismaticBackdrop variant="hero" />` fills the viewport. One green thing: the wordmark square.
- **Layout:** vertically centred column (`max-w-96`), pixel-22 wordmark, 16px gap, then the frosted satin plinth (`prism-card border border-frame`, 32px padding, ambient + hard shadow, 1px top specular highlight).
- **Card contents:** title "Sign in" (title role); Email; Password with a "Show password" toggle button; full-width primary "Sign in".
- **Card position:** top edge snaps to the grid, about 20vh from the top. Below 640px the card is full width minus 16px margins and the band is hidden.
- **Signature:** the snapped card and the bottom dither ramp.
- **States:**
  - Submitting: button shows block-loader + "Signing in…" and fields are read-only.
  - Wrong credentials: error under the form (`role="alert"`) and focus moves to Email.
  - Rate limited: countdown, button disabled until zero.
  - Disabled user: message, no retry.
  - API down: warning plate inside the card and the button disabled.
  - Already signed in: the server component checks `/v1/me` and redirects to `?next=` or `/`.

**`/[org]` (projects). A table, not cards.** With 5–30 projects, aligned columns make the per-environment status comparable down the page, and cards would scatter it.
- **Columns:** Name (body-strong, with the slug in mono-sm below it), Environments, Keys (tabular), Missing, Updated (relative). No chevron column. Rows stay 48px; the header row is `bg-surface`. The whole row is the link.
- **Environment strip:** one 12×12 cell per environment, followed by a mono-sm summary. Solid `--foreground-2` = complete. `.dither-50` = behind, with "staging −2" text. Hollow 1px frame = no secrets.
- **Filter:** an input with the `/` shortcut, shown only when there are more than 8 projects.
- **New project:** "New project" opens an inline create row at the top of the table: Name, then Slug (mono, auto-derived, editable, validated against `SLUG_RE`), then "Create project".
- **Empty state:** panel with the dither-ramp band, pixel-22 "No projects yet", the body line, primary "Create project", and a caption with mono `hush init`.
- **Loading:** 5 skeleton rows: `.dither-25` blocks of 160, 72, 40 and 64px.
- **1000 projects:** the filter plus server pagination (gap).
- **Below 768px:** row line 1 is name + strip, line 2 is keys · updated.
- **Signature:** the dithered environment strip.

**`/[org]/[project]` (overview).** **This becomes a comparison matrix instead of redirecting to dev.** The matrix is the answer to the real problem. This deviates from G2; the architect needs to confirm it.
- **Environment tabs:** a nav of Links, not Radix Tabs: Overview, dev, staging, prod, then "+ Environment". The active tab has a 2px `bg-foreground` underline and `aria-current`; inactive tabs are `text-foreground-3 hover:text-foreground`. The nav has `border-b border-line` and 24px below it. More than 5 environments overflow into a "More" menu.
- **Stats strip:** three pixel-22 numbers, each with a caption (12/16 `--foreground-3`) 4px below: Keys, Environments, Missing (in `--warning-text` only when above 0). One row, 48px gaps, no stretch.
- **Missing-keys nudge:** one per behind environment. `--warning-subtle` plate with no border, a hollow-warning mark before the sentence, padding 12px 16px, 8px between nudges, and a "Fill missing" button that opens a form with those keys pre-filled and values blank. **Never copy values from another environment automatically:** dev values in prod is the bug this tool exists to prevent.
- **Matrix panel:** rows are the union of keys, sorted "Missing first" then alphabetically (toggle: "A–Z").
  - Row header: the key in mono 500. The key column has a `border-r border-line`; the header row a `border-b border-line`.
  - The helper caption and the sort toggle share one 32px row, 12px above the matrix.
  - Column headers: the environment in mono plus "12/14" tabular.
  - Set cell: 8×8 solid `--foreground-2` square plus "v3" in mono-sm foreground-3.
  - Missing cell: 8×8 hollow `--warning` square plus "missing" in caption warning-text.
  - Shape and word both carry the state. Rows are 40px, sticky key column and sticky header.
- **Empty matrix:** "No secrets in demo yet" plus "Add secret" and "Import .env".
- **Below 768px:** the matrix scrolls horizontally inside its panel, with a 1px `--frame` line at the clipped edge and the key column kept sticky.

**`/[org]/[project]/[env]` (secrets workspace).** Header and tabs as on the overview.
- **Toolbar:** Filter (`/`), "Add secret" (primary), "Import .env", and a More menu: "Copy from another project", "Delete environment".
- **Missing nudge** for this environment when it is behind.
- **Table panel columns:** Key (mono 500, 40%), Value (30%), Updated (caption, relative; `<time>` with a full-timestamp tooltip), By, Actions.
- **Actions** are always visible, not hover-only: Show value (eye), Copy, and More (Edit value, Delete).
- **Footer:** "14 secrets" caption.

The value cell:
- **Masked:** a `--secret` well, 1px `--line`, 24px tall, holding a `.dither-50` bar 96×8px in `--foreground-3` ink.
  - **The bar is a fixed 96px, deliberately unrelated to value length.** The list API has no length, and length leaks information.
- **Revealing:** the button shows the block loader while the server action fetches the value. On arrival the bar steps 50% → 25% → 12% → off (see motion), and the value appears.
- **Revealed:** a solid `--revealed` plate with the value in mono 13 foreground, single line, truncated.
  - Multi-line values show the first line plus "+3 lines". An "Expand" toggle shows the full value in a read-only mono block, max 240px tall, scrolling.
  - Empty values show `""` in foreground-3.
  - A countdown chip reads "Hides in 28s" (caption tabular, warning-text).
  - The value hides automatically after 30s, on `visibilitychange` to hidden, on route change, and on Esc.
- **Copy:** fetches the value through the same audited server action, writes it to the clipboard and never renders it.
- **Edit value is write-only:** a blank mono textarea ("New value for STRIPE_KEY") and "Save to staging", sent with `If-Match: "<version>"`. **Write-only:** replacing a value shouldn't require revealing it, so editing creates no reveal audit entry.
- **Add secret:** an inline row at the top with a KEY input (mono, auto-uppercased, checked against `SECRET_KEY_RE`, `HUSH_` prefix rejected), a value textarea, and "Add to staging".
- **Import .env:** a right Sheet, 560px wide, full width below 640px.
  1. Textarea (mono 13, 12 rows) with placeholder `DATABASE_URL=postgres://…`.
  2. Parse it client-side with the shared `parseDotenv`.
  3. Preview table: key, status (New / Overwrites v3 / Skipped, exists / Invalid key), masked value.
  4. Checkbox "Overwrite existing keys" (off by default).
  5. Submit "Import 12 secrets to staging". Maximum 500.
- **Copy from:** a Dialog with Source project (Select), Source environment (Select), and the checkbox "Overwrite keys that already exist".
  - A preview lists the keys it will copy and skip, from the source's key list (no values).
  - Submit "Copy 9 secrets to staging".
- **Delete environment:** an AlertDialog that shows the secret count. Typing the environment slug is required when it contains secrets.
- **States:**
  - Loading: `loading.tsx` with 8 skeleton rows.
  - Filtered with no match: "No keys match "STRIPE"." plus "Clear filter".
  - Long keys (up to 256 characters): the cell truncates, with a Tooltip and the expand control.
  - 1000 secrets (the API limit): native scroll, sticky header, the filter as the main way in.
- **Below 768px:** Key and the value well stack in one cell, the meta line goes under the key, and actions collapse into the More menu except Show value.
- **Signature:** the dither dissolve on reveal.

**`/[org]/tokens`.**
- **Header action:** "Create token" expands an inline panel (not a modal) with:
  - Name (`ci-deploy`).
  - Access: a ToggleGroup, "Read only" or "Read and write".
  - Project: Select, "All projects" or a project.
  - Environment: Select, disabled until a project is chosen.
  - Expires: Select, Never / 7 days / 30 days / 90 days / Custom (number of days).
  - Submit: "Create token".
- **Reveal-once panel:** replaces the form.
  - A 4px `.dither-50` accent-ink frame around a solid `--revealed` plate with 16px padding.
  - The token in mono-lg, wrapping (`overflow-wrap: anywhere`), selectable, followed by "Copy token" (primary).
  - The warning line in warning-text, then a "Close" button.
  - Closing before copying opens an AlertDialog.
  - **Signature:** this panel is the only place accent dither appears. On mount the frame steps in 12% → 25% → 50% (150ms).
- **List (table) columns:** Name; Token (mono-sm `hush_ab12cd…`); Access; Limited to ("All projects" / "demo" / "demo · prod"); Last used ("Never" or relative); Expires ("Never" / "in 12 days" / "Expired" in warning-text plus an icon); Created; Revoke (destructive ghost button).
- **Revoked tokens:** collapsed under a "Revoked (4)" disclosure, in foreground-3, showing "Revoked 3 Dec 2026".
- **Empty state:** pixel-22 "No API tokens".

**`/[org]/audit`.**
- **Filters:** Project (Select, supported by the API), Action type (ToggleGroup: All / Writes / Reveals and exports / Sign-ins / Tokens).
- **Day headers:** sticky, pixel-22 "11 DEC 2026", 40px tall.
- **Row anatomy (32px):**
  - A 1px `--line` timeline rail with a 4×4 tick: accent = write, warning = reveal or export, destructive = delete, revoke or failed sign-in, frame = other. Colour always sits next to the action text.
  - Time: mono-sm `14:02:37`, tabular.
  - Actor: an email, `ci-deploy (hush_ab12cd)`, or "system".
  - Action: mono-sm `secret.reveal`.
  - Target: mono-sm `demo / prod / STRIPE_KEY`.
  - IP: mono-sm, right-aligned.
- **Row expansion:** a disclosure button opens a details panel with User agent, Request ID and Metadata (formatted JSON).
- **No hover affordance besides `--hover`.** The log is append-only, so there are no row actions.
- **Pagination:** a "Load older events" button using the cursor, not infinite scroll.
- **Below 768px:** line 1 is action + time, line 2 is actor · target; IP moves into the expansion.

## 8. Motion
CSS keyframes on Radix `data-state` / `data-side`, all in `app/motion.css` (imported after `dither.css`). No animation library. `steps()` only for the reveal dissolve, the reveal-once frame and the block loader. Everything that travels (4-8px, sheets) uses `--ease-out: cubic-bezier(.23,1,.32,1)` or `--ease-drawer: cubic-bezier(.32,.72,0,1)`. Colour changes stay instant. No scale on framed boxes. Durations: `--dur-1` 120ms, `--dur-2` 160ms, `--dur-3` 200ms, `--dur-sheet` 280ms, `--stagger` 24ms.

| surface / trigger | property | enter | easing | exit | reduced motion |
|---|---|---|---|---|---|
| Route content: projects, tokens, matrix view root | opacity, translateY 4->0 | 200ms, once on mount | --ease-out | none | opacity only 160ms |
| Env switch (workspace, keys 1-9) | none | instant | - | instant | same |
| Projects rows, first mount only | opacity, translateY 4->0 | 160ms; `--i` = row index; cap 8; total <=328ms | --ease-out | none | opacity 160ms, no delay |
| Projects filter, "Show more", appended rows | opacity | filter instant; appended 160ms no stagger | --ease-out | instant | instant |
| Matrix cell hover / arrow focus / Enter | bg, outline | instant | - | instant | same |
| Secrets/table row hover | bg | instant | - | instant | same |
| Button :active | `translate: 0 1px` | instant | - | instant | none |
| Reveal dissolve | mask 50->25->12->off | 150ms (3x50ms) | steps(1,end) | hide instant | instant |
| Reveal-once frame on mount | `::before` mask 12->25->50 | 150ms `q-materialise` | steps(1,end) | instant | static 50% |
| Copy confirm | Check icon opacity, scale .6->1 | 120ms | --ease-out | revert after 1500ms | opacity only |
| Dialog, AlertDialog | `q-dialog-in`; overlay `q-fade-in` | 200ms | --ease-out | `q-dialog-out` / 120ms | opacity 160/120 |
| Sheet right/left | translateX +/-100%; overlay fade | 280ms | --ease-drawer | 200ms | opacity 160/120 |
| Dropdown, Select | `[data-side=bottom]` q-drop, top q-rise | 140ms | --ease-out | `q-fade-out` 100ms | opacity 120/100 |
| Tooltip | opacity, only `[data-state=delayed-open]` | 120ms | --ease-out | instant | same |
| Toasts | Sonner defaults | - | - | - | Sonner built-in |
| Create panels, inline add-secret row | inner content q-rise; layout insert instant; focus first field immediately | 200ms | --ease-out | instant | opacity 160ms |
| Missing nudge | enters with route content | - | - | removed instantly | same |
| Stat numbers | no count-up | instant | - | - | same |
| Status light | never animates | instant | - | - | same |
| Sidebar <-> rail <-> top bar | breakpoint only | - | - | - | same |
| Page loading (`loading.tsx`) | `.q-delayed` (150ms delay) | 160ms | --ease-out | instant swap | same |
| Block loader | steps(3) 450ms infinite | - | - | - | static |
| Audit disclosure | details q-drop; chevron rotate 0->90 | 160ms | --ease-out | instant | opacity/none |

- **Stagger rule:** one staggered container per route (projects table only). 24ms, cap 8, never blocks input, never on matrix/secrets/tokens/audit rows.
- **High-frequency rule:** hover, focus, typing, filters, sort toggle, env tabs, j/k, 1-9, Esc are always instant.
- **In-flow enters** use fill-mode `backwards`, so a finished animation never holds a transform (which would re-parent the matrix's fixed tooltip).
- **Reduced motion:** under `@media (prefers-reduced-motion: reduce)` every selector above switches to `animation-name: q-fade-in` / `q-fade-out`, `animation-delay: 0` except `.q-delayed`; the `:active` translate (`motion-safe:` only), the dissolve, the materialise and the loader motion are removed. No `!important`.

## 9. Components (shadcn name → use; all components get hover, focus, active and disabled from the tokens)
- **Button.** Variants:
  - primary: --primary fill, --primary-foreground label; at most one per view region.
  - secondary: surface + frame.
  - ghost.
  - destructive: fill.
  - destructive-ghost: destructive-text.

  Height 32px (36px on forms, 44px below 640px). Loading = block loader + verb-ing label, width locked. Press = 1px drop (`translate: 0 1px`, off under reduced motion). Disabled = 40% opacity, `cursor: not-allowed`, no hover.
- **Input, Textarea, Label.**
  - Surface fill with 1px frame. Focus = the ring.
  - Error = destructive 1px border, a destructive-text message under the field with an icon, and `aria-invalid` plus `aria-describedby`.
  - Values and keys are mono.
  - Secret value fields get `autocomplete="off"`, `spellcheck={false}`, `data-1p-ignore`.
- **Select, ToggleGroup, Checkbox (square), Tooltip** (300ms open delay with a 120ms fade, 300ms skip window, instant close), **DropdownMenu, AlertDialog, Dialog, Sheet, Command, Sonner, Table, Kbd (custom):** standard behaviour, square corners, frame + hard shadow on floating layers.
- **Custom components:** PixelHeading, Wordmark, DitherBand, DitherFrame, StatusLight, DegradedBanner, EnvTabs, EnvStrip, MaskedValue, RevealButton, CopyButton, SecretRow, AddSecretRow, ImportSheet, CopyFromDialog, DiffMatrix, MissingNudge, TokenRevealOnce, AuditRow, BlockLoader, EmptyState, Skeleton (dither-25).
- **MaskedValue state machine:** `masked → loading → revealed → masked`, plus `error` ("Couldn't load the value. Retry", inline in the cell).

## 10. Copy
- **Login:**
  - Error: "Email or password is incorrect."
  - Rate limited: "Too many sign-in attempts. Try again in 42 seconds."
  - Disabled user: "This account is disabled. Ask the server administrator to re-enable it."
  - API down: "Sign-in is unavailable because the hush API is not responding. Try again in a minute."
- **Projects empty:** "No projects yet" / "A project holds the secrets for one app, split into dev, staging and prod." / "Create project" / "Then run `hush init` in the repo."
- **Behind nudge:** "staging is missing 2 keys that other environments have: SENTRY_DSN, RESEND_API_KEY." Button: "Fill missing".
- **Delete secret:** title "Delete STRIPE_KEY from prod?" / body "Apps reading prod lose this value on their next `hush run`. The last version is kept and can be restored." / buttons "Delete from prod", "Cancel" / toast "Deleted STRIPE_KEY from prod. Undo". Undo restores the last version through the restore endpoint, using the version number from the list.
- **Version conflict:** "STRIPE_KEY changed since you opened it (now v4). Reload to see the latest version."
- **Token once:** "Copy this token now. You won't see it again." Close-without-copy dialog: title "Close without copying the token?" / body "It can't be shown again. You can revoke it and create a new one." / buttons "Close without copying", "Go back".
- **Revoke token:** title "Revoke ci-deploy?" / body "Anything using hush_ab12cd… stops working on its next request. This can't be undone." / buttons "Revoke token", "Cancel".
- **API down banner:** "The hush API is not responding. Secrets can't be loaded or changed until it's back. Checking again in 30 s." Button: "Retry now".
- **Key check failed:** "The API is running but can't decrypt secrets. Reads and writes are blocked until the key check passes."
- **Empty and error panels:** `border-line`. `ApiErrorPanel` has no band; a hollow destructive 8px square sits before its pixel-22 title.
- **Empty states:**
  - Environment: "No secrets in staging" / "Add one, or paste a .env file."
  - Audit: "No events yet" / "Sign-ins, reveals and every change will appear here."
  - Tokens: "No API tokens" / "Create one for the CLI or a deploy server."

## 11. Accessibility and keyboard
**Focus order:**
1. Skip link ("Skip to content").
2. Sidebar.
3. Banner (if shown).
4. Header actions.
5. Tabs.
6. Toolbar.
7. Table.

**Keyboard map** (shortcuts ignored while focus is in an input; listed in the `?` dialog):
- `⌘K` / `Ctrl+K` command palette: go to a project or environment, Add secret, Import .env, Create token, Theme.
- `/` focuses the filter.
- `g p`, `g t`, `g a`: go to Projects, Tokens, Audit log.
- `1`–`9`: switch environment tab.
- `n`: new secret. `i`: import.
- `j` / `k`: next / previous row (moves focus to that row's Show value button).
- `r` shows or hides the focused row's value. `c` copies it. `e` edits it. `Delete` deletes it (opens confirmation).
- `Shift+R` hides all values. `Esc` hides all values or cancels an edit.

**Screen readers:**
- The masked bar is `aria-hidden`, with visually hidden text "Hidden value".
- RevealButton: `aria-pressed`, label "Show value of STRIPE_KEY" / "Hide value of STRIPE_KEY".
- The polite live region announces "STRIPE_KEY visible, hides in 30 seconds", "STRIPE_KEY hidden" and "Copied STRIPE_KEY". **Never the value itself.**

**Value safety:**
- **No analytics or session-replay package in v1** (no Vercel Analytics, Sentry replay or similar), because any DOM-capture tool can exfiltrate a revealed value.
- The value is never written to the console, URL, `title` attribute or Next data cache (`cache: "no-store"`). It is held only in component state.
- Copy counts as a reveal in the audit log.

**Tables and matrix:**
- Tables are native `<table>` with `<th scope>` and a caption ("Secrets in staging").
- DiffMatrix is `role="grid"` with a roving tabindex: arrows move between cells; Home/End go to row ends; Ctrl+Home/End go to grid ends.
- Enter on a missing cell opens "Add KEY to env". Enter on a set cell opens that environment with the row focused.
- Cells have accessible names like "SENTRY_DSN in staging: missing".

**Zoom:** at 200%, the sidebar collapses to the rail or sheet and tables scroll inside their panels.

## 12. Anti-slop bans
1. A scanline or CRT overlay anywhere.
2. Chromatic aberration, glow or text-shadow on text.
3. Animated dither noise or a shimmering skeleton.
4. Press Start 2P or any pixel face below 22px, in inputs, buttons, tables or values.
5. Dither behind any text.
6. Pixel or 1-bit styling on destructive dialogs. They stay plain sans on a solid elevated surface.
7. Green body text on black (the terminal costume).
8. Custom cursor sprites, sound effects, typewriter text effects, or blinking carets as decoration.
9. Uncalibrated neon/purple-pink AI-slop gradient blobs or cloudy glass behind readable secret values (satin translucency is reserved for panel/card/sidebar chrome; secret wells and sticky cells stay opaque).
10. A window-chrome title bar with stripes or close boxes on cards.

## 13. Coder handoff
**Files:**
- `app/globals.css`: tokens (§2), `@theme inline` mapping, base styles: `antialiased` on `<html>`, `::selection`, `.font-pixel`, scrollbar (`scrollbar-color: var(--frame) transparent`), the focus rule.
- `app/dither.css`: three tile classes, `.dither-frame`, `.grid-canvas` (/login only), the media queries.
- `app/motion.css`: motion tokens, keyframes and the overlay selectors (§8).
- `app/fonts.ts`: the three faces.
- `components/theme-provider.tsx`.
- `components/ui/*`: shadcn add for button, input, textarea, label, dropdown-menu, dialog, alert-dialog, sheet, tooltip, select, toggle-group, checkbox, sonner, command, table. Restyle them to radius 0, the frame border and the hard shadow.
- `components/q/*`: the custom components from §9.

**Milestone 0 ships:**
- Tokens, dither.css, fonts and the theme provider.
- `/login` with all its states.
- The `(app)/layout.tsx` shell: sidebar with the Projects item, StatusLight with `api/health`, user menu with theme and sign out (wire sign-out in M1 if the API isn't ready), DegradedBanner, and `error.tsx`.
- `/[org]` as the projects page empty state, showing the org and email from `/v1/me`.

**Milestone 0 does not ship:** tables, matrix, MaskedValue, the command palette and the keymap (M2), tokens and audit (M4).

**Verification:**
- Screenshots at 375, 768 and 1440, dark and light, for every state listed above.
- axe with zero violations.
- Tab through each screen to confirm every focus ring is visible.
- Toggle `prefers-reduced-motion`.
- Throttle fonts in DevTools and record CLS = 0.
- Stop the API and confirm the shell renders the banner, not a white screen.

## 14. Gaps in the plan
1. **Projects list.** `GET projects` has no per-environment key counts, union key count, or last-updated time. It needs a stats variant or N+1 calls. `projects.updated_at` isn't updated when secrets are written.
2. **"By" column.** `updatedBy` is a bare ID, and it's unclear whether that's a user or a token. It needs `{type, name}`.
3. **Audit event shape.** It isn't specified. Rows need actor email or token name + prefix, project and env slugs, and a server-side `action` filter (the action-type filter is client-side until then).
4. **Tokens list.** It omits `lastUsedIp`, which the table has.
5. **Disabled user at sign-in.** The response code isn't defined (risk of a redirect loop). It needs a `user_disabled` code.
6. **Auth proxy and 429s.** The proxy copies only status, body and cookies, so the rate-limited countdown can't read `Retry-After` / `X-Retry-After`.
7. **`apiFetch` network errors.** There's no code for an unreachable API. Propose `api_unreachable`.
8. **Not in G2.** The `app/api/health` route and the `/[org]/[project]` overview replacing the redirect both need architect sign-off.
9. **Password reset or change.** It's out of scope, so the login has no "Forgot password" link. That's a credibility gap if the product is ever sold.
10. **Unit of "behind".** It should be "missing a key that any other environment has" (the union), not "fewer keys". Equal counts can still be missing different keys.
