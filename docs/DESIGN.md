# hush design system

Hush uses a cobalt navigation bar, square reading surfaces and a tilted white label with a pixel lock. The same lock appears on project folders and the app icon. `app/favicon.ico` and `public/apple-touch-icon.png` are drawn from `app/icon.svg`; mail apps use them as the sender picture, so redraw both when the icon changes. The sign-in page pairs a cobalt halftone astronaut in a hush pose with a plain reading surface.

Run the web app in development and open `/_design` for the live reference: every token, type role and shared component, drawn by the shipped code. It is a 404 in production. This file holds the rules. When you add a shared component or token, add it to `components/design/design-view.tsx` too.

## Building a page

Compose pages from these parts in `apps/web/components/q`. Do not rebuild them in a feature folder.

| Part | Use |
|---|---|
| `Page` | The root of every dashboard page. `fit` keeps the whole page in the window |
| `PageHeader` | The title with actions on the right, a control beside the title (`meta`), and one line of state under it (`status`) that keeps its height while it loads |
| `Pane`, `PaneBar`, `PaneScroll`, `PaneFoot` | Framed data: controls, the part that scrolls, then counts, paging and shortcut hints |
| `SearchField` | Every search and filter field, with its shortcut key and a clear button |
| `EmptyState` | Nothing here yet, with the one action that starts it |
| `Command` | A terminal command with a copy button. Never holds a credential |
| `CoverageBar`, `Mark`, `Kbd` | Keys set out of all keys, a state square beside its word, a shortcut key |

**One screen first.** `Page fit` works in windows of at least 64rem by 40rem (the `fit:` variant). There the header, filters and pane bars stay in view and only `PaneScroll` moves. In smaller windows and at high zoom the page scrolls as usual, so nothing is cut off. A page that lists cards (`/[org]`) does not use `fit`.

- Put a second group beside the first, not under it, once there is room and people use both at once: linked and not linked. Help and one-off setup open in a `Sheet`, so the page keeps one job.
- Tabs of one page share one frame. The title, status line, tabs, buttons, bar and table header stay at the same place on every tab. If a tab adds something, put it inside the pane, or at the inner end of the button row so the others do not move. Disable a button that has nothing to do; do not remove it.
- `fit` starts at 64rem. Two columns inside it must also fit at 64rem, or a pane shrinks and its content is drawn over the next one.
- Three levels of text: the title or name in `text-foreground`, its value in `text-foreground-2`, labels and times in `text-foreground-3`. Colour marks only what needs action. Long explanations and key lists sit behind a disclosure that gives the count.
- Show one way at a time behind a `ToggleGroup` when there are two ways to do the same thing.
- A box that scrolls on its own needs `relative`. Otherwise the hidden `sr-only` labels inside it make the page scroll. `PaneScroll` has it.
- Sticky rows inside a pane stay below `z-[15]`, where the frame lines are drawn.

**Layout scale.** Sizes come from `@theme` in `app/globals.css`. Use them as `h-control`, `h-row`, `min-h-bar` and `px-pane`.

| Name | Size | Use |
|---|---|---|
| `control` | 36px | Buttons in a page header, fields, segmented controls |
| `row` | 40px | One line of a table |
| `bar` | 44px | The bar above or below data |
| `pane` | 16px | Inline padding of panes, their bars and their cells |

Controls grow to 44px on touch screens. Leave 8px inside a group and at least 16px between groups.

## Layout and alignment

The main navigation shares a centered, 1296px content column with the workspace. It moves to a full second row on phones. Keep Projects, Tokens, Vercel and Audit log visible; Vercel shows only when the API has it turned on. Put account actions and the theme switch at the right. Align page titles to the left and actions to the right, wrapping the actions on narrow screens. Keep forms and tables left aligned. Center the sign-in heading and empty states.

- Keep corners at 0px. Use `ViewfinderFrame` for outer surfaces. Extend 1px drafting rules 7px past each corner.
- Primary, secondary and destructive buttons extend rules 4px at rest, 7px on hover and 2px on press. Leave `gap-4` between adjacent drafting buttons.
- Never clip `.optical-pane`, `.draft-frame` or `.draft-btn`. Use a separate child for scrolling. Keep positioning rules in the components layer so fixed dialogs and sticky headers win.
- Use one opaque surface with borderless tonal sections inside. Place filter bars directly on the workspace. Sticky headers and matrix key columns use opaque `bg-surface`. Keep backdrop blur on modal overlays only.
- Draw table row hover accents on `tr.draft-row > :first-child::before` to preserve column alignment.

## Color

The root palette in `apps/web/app/globals.css` also styles portal content. The masthead uses white ink on cobalt in both themes. Keep its inverse colors local to the header. Use a single cobalt token for the masthead, artwork, primary actions and the selected project: everything that carries white ink. Coverage bars, set squares, folder icons and empty-state icons use `mark`, which is cobalt in light mode and a brighter blue in dark mode, where cobalt is only 1.9:1 against a panel. Use white ink on cobalt. On reading surfaces, `text-accent-text` uses cobalt in light mode and near-white in dark mode for contrast. Light is the initial theme. Saved light, dark and system preferences take precedence.

| Role | Light | Dark |
|---|---|---|
| Masthead and sign-in artwork | `#1025df` | `#1025df` |
| Workspace | `#f5f6fc` | `#10111a` |
| Reading surface | `#ffffff` | `#191b26` |
| Sticky headers | `#eef1fb` | `#232634` |
| Primary text on panels | `#17171b` | `#f6f6f7` |
| Secondary text | `#42424b` | `#d2d2d8` |
| Muted text | `#62626c` | `#ababb5` |
| Primary action on panels | `#1025df` | `#1025df` |
| Set squares, coverage bars, icons (`mark`) | `#1025df` | `#5470ff` |
| Outlines of controls (`frame`) | `#878792` | `#717995` |
| Destructive action | `#c02048` | `#d62c54` |
| Warning text | `#903900` | `#ffd185` |
| Destructive text | `#b31540` | `#ff9bae` |
| Masked secret well | `#e6ebfa` | `#2c3043` |
| Revealed value | `#f5f5f6` | `#26262b` |

Measure every new pair in both themes. The lowest shipped ratios:

| Pair | Needs | Light | Dark |
|---|---|---|---|
| Muted text on `hover` | 4.5 | 5.06 | 5.99 |
| Warning text on `hover` | 4.5 | 6.36 | 9.55 |
| Destructive text on `hover` | 4.5 | 5.69 | 6.85 |
| White on primary / on destructive | 4.5 | 8.93 / 5.93 | 8.93 / 4.83 |
| `frame` on `surface` | 3 | 3.15 | 3.48 |
| `mark` on `hover` | 3 | 7.49 | 3.34 |
| `destructive` outline on `elevated` | 3 | 5.93 | 3.23 |
| Focus ring on `hover` | 3 | 7.49 | 12.63 |

- A control that can't be used fades to `--disabled` (0.6), so its label can still be read. Say why it is off where people can't guess it.
- The focus ring is white on anything filled with cobalt, also when it is drawn inside the control.

## Typography

- General Sans carries body copy, navigation, table headings, counts and controls. Our own `@font-face` rules load the files from Fontshare; never link its stylesheet, since a third-party stylesheet can read what a page shows. The system sans stack covers offline use.
- Use self-hosted Departure Mono at 11px for shortcut labels, 22px for the wordmark and secondary headings, and 33px for the sign-in wordmark. Use General Sans for dashboard page titles, always with `type-page` (28px, 24px on phones). Balance multiline display text on narrow screens.
- Use IBM Plex Mono for secret names, values, commands and JSON.

## Motion and texture

- The sign-in portrait has a 10px pixel field at its edges. The visor reflects a moving horizon sampled on a convex surface. The reflection follows the pointer and stays behind the glove. Keep the lens mask aligned with the portrait's crop.
- Reuse the portrait's moving square blocks and fine grid in opposite corners of the full cobalt masthead. Draw its light blocks and grid in a brighter blue, never white, which fades the cobalt. Keep navigation tabs transparent. Brighten the label on hover and use the sliding white underline for the current page. Primary and secondary drafting buttons continuously show a smaller version of the field in their corners, even on touchscreens. Keep labels clear and destructive actions in their warning colors.
- Pause decorative canvases offscreen and in hidden tabs. High contrast and forced colors hide the pixel field. Reduced motion leaves the portrait and field still and switches themes immediately.
- Theme changes use a 560ms full-screen View Transition. The new theme spreads from the triggering control with a stepped pixel edge. Switch immediately if a password, secret, newly issued token or backup code is visible.
- The loader is a row of 4px blocks, never a round spinner: `BlockLoader` in place, `PendingLabel` in a button, `NavigationProgress` on the link that was pressed.
- Do not add a `loading.tsx`. Its boundary is new on every route change, so each click would swap the open workspace for a skeleton, break the shared View Transitions and answer 200 before a 404 or a redirect is known. The dashboard layout holds the only page skeleton. It waits 400ms for what the page reads, then shows `PageSkeleton`; a faster page is sent whole. Inside dialogs, sheets and panels, skeletons use `q-delayed` (150ms, then a 200ms fade). The list of Vercel projects is the exception: another company answers it and it always takes a moment, so its five row-high skeletons show at once, and the list unrolls in their place (`q-panel-in`). Coming back in the same tab shows the last list without either.
- A skeleton has the size and position of the real thing, so nothing moves when it arrives. It always draws the same number of lines at the same widths, and never a name, a count or a length from the vault.
- Between public pages and sign-in, the new page spreads over the last one from the link that was pressed, with the pixel edge of the theme change (`PageWipe`, 560ms). Never from the dashboard, and never while a password is shown.
- Every dashboard page arrives in parts: title, controls, then content, 360ms and 40ms apart. It comes 32px from the side the tab went to, or 14px from below when no tab changed. Changing the environment moves only what is under the tabs. Keys 1 to 9 move nothing (`data-still`).
- Use shared View Transitions for project titles, the selected environment and the directory marker. Reposition project cards when filtering by status. Keep typing immediate and never cross-fade a previous vault into the next one.
- Navigation, environment tabs and segmented controls share `useSlidingIndicator`. The active plate glides for 255ms. Keep the current workspace visible during route changes. Inline forms, sheets and dialogs animate separately.
- The main underline goes to the pressed tab at once, and blocks fill under its label when the page takes longer than 120ms. An environment tab only shows the blocks: "prod" must not look selected above the values of dev. Keys 1 to 9 move the plate without a slide.
- Open values hide the moment another page is asked for, not when it arrives. Navigate with `WorkspaceLink`, or call `announceLeaving` before `router.push`.
- Back and forward return to the same rows and the same link (`ReturnPoint`). A link opens its page at the top.
- Animate transform, opacity and clip-path only. Keep feedback between 100 and 255ms, leave faster than you enter, and drop a motion that does not say what happened or where something went. `/_design` in development lists every duration.
- A secret or token that was just added or changed wears a cobalt rail on its row for 1.6s (`useArrivals`), since it lands in the alphabet and not where it was typed. Filtering never marks a row. A deleted row fades to 40% until the new list is there. Reduced motion shows the rail without drawing it.
- What opens inside a page uses `q-panel-in` and closes at once. An open secret value appears without it.
- Masked values dissolve in six steps over 180ms. The 30s timer stays visible while a value is revealed. Reduced motion replaces the dissolve with a short fade.

### First load

The first page load of a browser session plays one animation, on `/` and in the dashboard: a pixel sound wave goes quiet, its flat line gathers into the pixel lock, the lock shuts, and the keyhole opens onto the page. It is the only one of its kind. Do not add a second splash, and do not use it as a loading state.

- It takes 1260ms and never holds anyone up. The page loads underneath. Any key, click, tap or turn of the wheel ends it and still reaches the page. CSS hides it after 1.4 seconds if the script stops.
- It counts as played only when it was on screen. Someone who starts at sign-in sees it when the dashboard opens, and a page the browser loaded early or in a tab behind plays it when it is looked at.
- It does not play on later loads, on navigation inside hush, in a tab opened from hush, after a page that took 3 seconds to arrive, or with reduced motion, high contrast or forced colors.
- `INTRO_PAGES` in `lib/intro.ts` lists where it may play. Keep out pages where someone is in the middle of something: sign-in, `/connect`, `/send`, `/vercel/callback` and the legal pages.
- `playIntro` runs from an inline script with the nonce of the page, so it can use nothing from outside itself. It draws on one small canvas, a pixel for each block, in cobalt, `#2f55ff` and white. It never draws characters, so nothing in it looks like a secret.
- Replay it with the button under Motion on `/_design`.

## Landing page

- `/` shows visitors one message, one action and the astronaut in the middle. Signed-in browsers go to their first org (`proxy.ts` rewrites to `/open`). `/security`, `/agents`, `/privacy` and `/terms` are public.
- `use-shader.ts` runs the two WebGL scenes. In the hero the portrait bends by depth, so the helmet turns, the hand moves with it and the visor reflects a planet. The footer is that planet at full size, with "hush" on its horizon in square pixels. Both follow the pointer and look around slowly when there is none.
- Without WebGL, or in forced colors, the plain portrait and a dark footer show. Reduced motion paints one still frame. Scenes stop offscreen and in hidden tabs.
- Mark text over a scene with `data-calm` (two per section) to keep stars off it.
- Marketing headlines use `type-pixel-hero`: Departure Mono at 33, 44, 55 or 66px. White ink on cobalt uses `on-cobalt`, and its one filled action is the `inverse` button.
- The action follows the API: "Create an account" only when sign-up is open, otherwise "Sign in" and a note.
- The hero says what hush is in its first sentence: "hush is a secrets manager for developers." Visitors did not understand the page without it, so a joke or a slogan never takes its place.
- Under the hero the landing page follows the layout of linear.app, in our own type, colours and square corners. A 1344px column. Each section has a heading of two short sentences, the second in `foreground-3` (`Title`), then one frame split into panels by a line (`Frame`, `Panel`): a real picture on top that fades out (`Shot`), and a name with a few words under it. The heading starts on the same line as the frame, the hero and the footer. On a phone the frame runs to both edges and its panels stack. 192px between sections, 128px on a phone.
- The order is: `how.tsx`, one drawing; `Keys` in `features.tsx`, panels of 2 and 1; `why.tsx`, two blocks of colour; `Share`, two equal panels; `more.tsx`, three links in plain text. The hero and the footer keep their own layout. Earlier versions said more, and people were overwhelmed: fewer than 160 words, with those in the drawing, stand between the hero and the footer. To add something, take something out. No quotes or logos of customers until there are real ones.
- `sourceUrl` in `site.ts` is empty until the repository is public. Set it and the footer and `/security` link to the code. The licence forbids selling hush, so say "read the code" and never "open source".
- `opengraph-image.png` is the hero at 1200 by 630 without the links and the button. Take it again when the headline or the first sentence changes.
- Each section comes in once, when it is scrolled to (`Reveal`): 420ms, parts 45ms apart. After that its drawings repeat while they are on screen. In the first drawing (`how.tsx`, 14 seconds) three panels of equal width show the same lines: a .env file, hush, a computer. `hush up` slides them into hush once, and `hush run` out to a laptop and then a server, with 3 seconds to read after each. A line crosses its panel in 1080ms, 90ms after the one above, and turns into the dithered veil exactly at the border. No wires, no boxes that fly. Beside it only the connection repeats (12 seconds, 5 at rest on each side). The price stands still: a rolling $0 looks like a price that changes. Text never disappears in a loop. `MotionToggle` ("Pause motion") stops all of them. Paused or with reduced motion, drawings stand there finished.
- The pictures come from the real dashboard with demo data. When a page in them looks different, take them again: `bun run --cwd apps/web build && bun run --cwd e2e shots` (needs `cwebp`). `x` and `y` on `Shot` say which part shows.
- A command, key or file name inside a sentence uses `Code` (`components/q/code.tsx`): mono on a slight tint.
- `/agents` shows the whole setup prompt for coding agents, so people can read it before they paste it. `/agents.md` serves the same text. The Tokens page copies it with the new token's project and environment added. All come from `lib/agent-prompt.ts`; change it when a CLI command it names changes.
- The public pages have no roadmap. While sign-up is closed they describe hush as it will be at launch, including parts that are not built. When sign-up opens they show only what is `live` in `app/(marketing)/site.ts`, so turn each one on in the commit that ships it. The operator, contact address and date for the legal pages are in `app/(marketing)/site.ts`.

## Screen contracts

- `/login` places the astronaut on the left and an unboxed email and password form on the right. Stack the artwork above the form on mobile. The same layout holds `/login/code`, `/login/sign-up` and `/login/reset`. Reset, sign-up and GitHub appear only when the API has them turned on.
- `/login/code` asks for an authenticator code and offers a backup code as the alternative. Trusting the device is off by default. Every form for signed-out people has `method="post"`: sent before the scripts have loaded, a plain form would put the password in the address.
- The account menu opens password, passkeys, authenticator and GitHub in dialogs. Authenticator setup has three steps: confirm it's you, scan, save backup codes. The QR code is always black on white. Closing before the backup codes are copied or downloaded warns once.
- `ProofFields` in `components/shell/account.tsx` is the only place that asks a signed-in user to confirm who they are. Reuse it for new sensitive actions. It offers a passkey under the field when the user has one. `ProofDialog` wraps it for a single step: opening many secrets, turning token alerts off. `ProofForm` is its body, for a dialog that needs more than one step.
- Delete account is the last item in the account menu and the only red one. Its dialog says what goes and that it can't be undone, asks for proof, and then confirms and says how long backups keep a copy.
- The bot check on `/login/sign-up` takes no space unless Cloudflare wants a click. If it can't load, the form says so and offers a retry.
- `/[org]?setup` is the guided setup. It lives on `/[org]` because any `/[org]/<name>` could be a project. Three steps: connect a computer, bring in keys, run the app. An account with no projects lands here. The steps are read from real data in `lib/setup.ts`, so closing the tab loses nothing. Steps sit in a cobalt rail on desktop and in a row on phones; the current one has `aria-current="step"` and a filled number, a done one has a check. Run is locked until there is a project. Each step has one primary action.
- The first two steps show a command and read the page again every 2.5 seconds, for up to ten minutes, until the computer has signed in and the keys have arrived. They never show or ask for a token. Keys has three ways: One project (`hush up`), All of them (`hush scan`) and In the browser, which is chosen when no computer is connected.
- Finish and Skip set the `setup-done` cookie on `/[org]` for a year. Until then, a half-finished setup shows as one line above the project list. Tokens always links back to it.
- `/[org]` shows a project grid with key counts and clickable environment coverage bars. A card is one line of name and status over one row of environments. With multiple projects, show search and a missing-values filter. Keep a searchable project directory beside the comparison and secrets views on desktop and behind Switch project on small screens. Each environment shows the number of keys set over the number of distinct project keys. Solid ink marks present keys, muted dither marks missing keys and a blank bar indicates an empty project.
- `/[org]/[project]` places a single expandable missing-value count and sort control above the comparison grid. Expand the count for per-environment fill and copy actions. On phones, keep three environment columns visible by hiding the age and stacking column labels above counts. The menu before Import .env has the entries of the environment menu, except deleting, and each opens a list of environments first. Keep arrow-key navigation, sticky columns and the sticky header row.
- `/[org]/[project]/[env]` keeps import and add actions at the same place as Overview, with the environment menu before them. The pane bar holds the key count, the missing count with Fill missing, and the key filter. A key that other environments have and this one lacks is a table row marked Missing with Add value. The empty state shows only when there are no such keys either. Shortcut hints stay in the pane foot, and phones hide them. On phones a row is the key, then the veil and its version on one line; a revealed value takes the full line.
- `/[org]/shared` is one full-width list: name, a mark for each environment that has a value, the number of projects, and when it was last read. A key opens a sheet with one value per environment, then where it is used. Editing or deleting one names every environment it changes. Link projects, beside Used by, opens a dialog with every project and its environments to tick; an environment takes the value of the same name, or asks which one when there is none. Saving a new shared key opens its sheet, because linking comes next. The first visit shows an empty state with one action.
- `SharedMark` stands beside a key that comes from a shared key, in tables and lists. In the comparison grid a small link takes the place of the square. Such a row offers Open shared key and Unlink instead of Edit.
- `/[org]/tokens` is one full-width list. Create token opens the form above it. Set up a computer opens a sheet that shows one way at a time: With an agent or By hand. New tokens start masked in a one-time copy panel, which says where it goes: `HUSH_TOKEN` on a server, or `hush login --token`. No command ever holds a credential. The bell on each token shows whether email alerts are on; it appears only when the API can send email.
- `/[org]/vercel` has three states: an empty state with one action, connected, and cut off by Vercel. Connected names the team in the status line, with Send everything again and Disconnect in the page menu, then two columns with counts. A linked project shows one line for each target; keys that were not sent are a count that opens to the reason and the names. Edit link and Unlink are in the row menu. A Vercel project without a link has one Link button, which offers a new hush project or one the user has; a shared name goes straight to its twin. More than eight get a search field. A new link is made in a dialog with two steps: choose, then see which keys are added or replaced. The page reads itself again while something is being sent. `DeployNote` appears under production, here and in `VercelLine`, only while the live site is older than the values, and offers Redeploy to owners and admins. `/vercel/callback` finishes a connection and explains a failure in place.
- `VercelLine` is the status line of a project page. It is one line that links to the Vercel page and shows only the target that needs the most attention, so its height never changes above 365px. The full story is on the Vercel page.
- `/connect` is where `hush login` sends the browser. The code from the terminal is the largest thing on it, with the warning to refuse a page someone else sent directly below. Then the computer, address, time and account, what it may do (read and write, or read only), `ProofFields`, and Connect computer beside Refuse. Every outcome replaces the form with one title and one line.
- `/send` is for someone who may never have heard of hush. It says who asks, by email address, for which project and environment, and warns to go on only when they expected it. Then one field per key, Send with the count, and Report this link. Every outcome replaces the form with one title and one line, and takes the focus.
- Ask someone for a key is in the environment menu, and in the add form as a hint. Its dialog starts with the keys this environment lacks. The link shows once. `OpenLinks` puts one line for each open link above the table: the keys, whether it was opened, until when, and Cancel link.
- `/[org]/audit` groups events by day under sticky column and day headers. Load older events stays in the pane foot. Keep category, project and text filters above the log, with local or UTC timestamps and NDJSON export.

## Secret safety and accessibility

1. Masked secret veils stay fixed width (`w-28` / `112px`) so value length never leaks visually.
2. Zero dither behind readable text or revealed secret values; revealed values sit on opaque `bg-revealed`.
3. Auto-hide revealed values after `30s`, on `Esc`, and on `document.visibilityState === "hidden"`.
4. Secret edits are write-only (never prefill old plaintext); `Fill missing` never copies values between environments.
5. Plaintext secrets and tokens never appear in URLs, page titles, console logs, or RSC payloads.
6. All dialogs return focus to their trigger on `Esc`/close; inputs stay `>=16px` (`text-base sm:text-sm`) on mobile to prevent iOS Safari zoom.
