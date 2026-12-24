# hush design system

Hush uses a cobalt navigation bar, square reading surfaces and a tilted white label with a pixel lock. The same lock appears on project folders and the app icon. `app/favicon.ico` and `public/apple-touch-icon.png` are drawn from `app/icon.svg`; mail apps use them as the sender picture, so redraw both when the icon changes. The sign-in page pairs a cobalt halftone astronaut in a hush pose with a plain reading surface.

## Layout and alignment

The main navigation shares a centered, 1296px content column with the workspace. It moves to a full second row on phones. Keep Projects, Tokens, Vercel and Audit log visible; Vercel shows only when the API has it turned on. Put account actions and the theme switch at the right. Align page titles to the left and actions to the right, wrapping the actions on narrow screens. Keep forms and tables left aligned. Center the sign-in heading and empty states.

- Keep corners at 0px. Use `ViewfinderFrame` for outer surfaces. Extend 1px drafting rules 7px past each corner.
- Primary, secondary and destructive buttons extend rules 4px at rest, 7px on hover and 2px on press. Leave `gap-4` between adjacent drafting buttons.
- Never clip `.optical-pane`, `.draft-frame` or `.draft-btn`. Use a separate child for scrolling. Keep positioning rules in the components layer so fixed dialogs and sticky headers win.
- Use one opaque surface with borderless tonal sections inside. Place filter bars directly on the workspace. Sticky headers and matrix key columns use opaque `bg-surface`. Keep backdrop blur on modal overlays only.
- Draw table row hover accents on `tr.draft-row > :first-child::before` to preserve column alignment.

## Color

The root palette in `apps/web/app/globals.css` also styles portal content. The masthead uses white ink on cobalt in both themes. Keep its inverse colors local to the header. Use a single cobalt token for the masthead, artwork, folder icons, primary actions, selected project and coverage bars. Use white ink on cobalt. On reading surfaces, `text-accent-text` uses cobalt in light mode and near-white in dark mode for contrast. Light is the initial theme. Saved light, dark and system preferences take precedence.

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
| Warning text | `#903900` | `#ffd185` |
| Destructive text | `#b31540` | `#ff9bae` |
| Masked secret well | `#e6ebfa` | `#2c3043` |
| Revealed value | `#f5f5f6` | `#26262b` |

## Typography

- General Sans from Fontshare carries body copy, navigation, table headings, counts and controls. The system sans stack covers offline use.
- Use self-hosted Departure Mono at 11px for shortcut labels, 22px for the wordmark and secondary headings, and 33px for the sign-in wordmark. Use General Sans for dashboard page titles. Balance multiline display text on narrow screens.
- Use IBM Plex Mono for secret names, values, commands and JSON.

## Motion and texture

- The sign-in portrait has a 10px pixel field at its edges. The visor reflects a moving horizon sampled on a convex surface. The reflection follows the pointer and stays behind the glove. Keep the lens mask aligned with the portrait's crop.
- Reuse the portrait's moving square blocks and fine grid in opposite corners of the full cobalt masthead. Draw its light blocks and grid in a brighter blue, never white, which fades the cobalt. Keep navigation tabs transparent. Brighten the label on hover and use the sliding white underline for the current page. Primary and secondary drafting buttons continuously show a smaller version of the field in their corners, even on touchscreens. Keep labels clear and destructive actions in their warning colors.
- Pause decorative canvases offscreen and in hidden tabs. High contrast and forced colors hide the pixel field. Reduced motion leaves the portrait and field still and switches themes immediately.
- Theme changes use a 560ms full-screen View Transition. The new theme spreads from the triggering control with a stepped pixel edge. Switch immediately if a password, secret, newly issued token or backup code is visible.
- Use shared View Transitions for project titles, the selected environment and the directory marker. Reposition project cards when filtering by status. Keep typing immediate and never cross-fade a previous vault into the next one.
- Navigation, environment tabs and segmented controls share `useSlidingIndicator`. The active plate glides for 255ms. Keep the current workspace visible during route changes. Inline forms, sheets and dialogs animate separately.
- Masked values dissolve in six steps over 180ms. The 30s timer stays visible while a value is revealed. Reduced motion replaces the dissolve with a short fade.

## Landing page

- `/` shows visitors one message, one action and the astronaut in the middle. Signed-in browsers go to their first org (`proxy.ts` rewrites to `/open`). `/security`, `/agents`, `/privacy` and `/terms` are public.
- `use-shader.ts` runs the two WebGL scenes. In the hero the portrait bends by depth, so the helmet turns, the hand moves with it and the visor reflects a planet. The footer is that planet at full size, with "hush" on its horizon in square pixels. Both follow the pointer and look around slowly when there is none.
- Without WebGL, or in forced colors, the plain portrait and a dark footer show. Reduced motion paints one still frame. Scenes stop offscreen and in hidden tabs.
- Mark text over a scene with `data-calm` (two per section) to keep stars off it.
- Marketing headlines use `type-pixel-hero`: Departure Mono at 33, 44, 55 or 66px. White ink on cobalt uses `on-cobalt`, and its one filled action is the `inverse` button.
- The action follows the API: "Create an account" only when sign-up is open, otherwise "Sign in" and a note.
- `/agents` shows the whole setup prompt for coding agents, so people can read it before they paste it. `/agents.md` serves the same text. The Tokens page copies it with the new token's project and environment added. All come from `lib/agent-prompt.ts`; change it when a CLI command it names changes.
- The public pages have no roadmap. While sign-up is closed they describe hush as it will be at launch, including parts that are not built. When sign-up opens they show only what is `live` in `app/(marketing)/site.ts`, so turn each one on in the commit that ships it. The operator, contact address and date for the legal pages are in `app/(marketing)/site.ts`.

## Screen contracts

- `/login` places the astronaut on the left and an unboxed email and password form on the right. Stack the artwork above the form on mobile. The same layout holds `/login/code`, `/login/sign-up` and `/login/reset`. Reset, sign-up and GitHub appear only when the API has them turned on.
- `/login/code` asks for an authenticator code and offers a backup code as the alternative. Trusting the device is off by default.
- The account menu opens password, passkeys, authenticator and GitHub in dialogs. Authenticator setup has three steps: confirm it's you, scan, save backup codes. The QR code is always black on white. Closing before the backup codes are copied or downloaded warns once.
- `ProofFields` in `components/shell/account.tsx` is the only place that asks a signed-in user to confirm who they are. Reuse it for new sensitive actions. It offers a passkey under the field when the user has one. `ProofDialog` wraps it for a single step: opening many secrets, turning token alerts off. `ProofForm` is its body, for a dialog that needs more than one step.
- Delete account is the last item in the account menu and the only red one. Its dialog says what goes and that it can't be undone, asks for proof, and then confirms and says how long backups keep a copy.
- The bot check on `/login/sign-up` takes no space unless Cloudflare wants a click. If it can't load, the form says so and offers a retry.
- `/[org]` shows a project grid with key counts and clickable environment coverage bars. With multiple projects, show search and a missing-values filter. Keep a searchable project directory beside the comparison and secrets views on desktop and behind Switch project on small screens. Each environment shows the number of keys set over the number of distinct project keys. Solid ink marks present keys, muted dither marks missing keys and a blank bar indicates an empty project.
- `/[org]/[project]` places a single expandable missing-value count and sort control above the comparison grid. Expand the count for per-environment fill and copy actions. On phones, keep three environment columns visible by hiding the age and stacking column labels above counts. Keep arrow-key navigation and sticky columns.
- `/[org]/[project]/[env]` keeps import and add actions in the same order as Overview. Place the key filter beside the tabs when space allows.
- `/[org]/tokens` keeps creation inline. New tokens start masked in a one-time copy panel. The CLI guide opens to sign-in after creation and never puts a credential in a command. The bell on each token shows whether email alerts are on; it appears only when the API can send email.
- `/[org]/vercel` has three states: an empty state with one action, connected, and cut off by Vercel. Connected shows the team, the linked projects with a line for each target, and Vercel projects without a link. Each of those offers Link, to any unlinked hush project, and Add to hush, which makes one of the same name. A shared name offers only its twin. A new link is made in a dialog with two steps: choose, then see which keys are added or replaced. A key Vercel already had from elsewhere is named under its target, with what to do. The page reads itself again while something is being sent. `DeployNote` appears under production, here and in `VercelLine`, only while the live site is older than the values, and offers Redeploy to owners and admins. `/vercel/callback` finishes a connection and explains a failure in place.
- `VercelLine` under the environment tabs says where the secrets on this page go and whether they arrived. It is plain text on the workspace, not a panel.
- `/[org]/audit` groups events by day. Keep category, project and text filters above the log, with local or UTC timestamps and NDJSON export.

## Secret safety and accessibility

1. Masked secret veils stay fixed width (`w-28` / `112px`) so value length never leaks visually.
2. Zero dither behind readable text or revealed secret values; revealed values sit on opaque `bg-revealed`.
3. Auto-hide revealed values after `30s`, on `Esc`, and on `document.visibilityState === "hidden"`.
4. Secret edits are write-only (never prefill old plaintext); `Fill missing` never copies values between environments.
5. Plaintext secrets and tokens never appear in URLs, page titles, console logs, or RSC payloads.
6. All dialogs return focus to their trigger on `Esc`/close; inputs stay `>=16px` (`text-base sm:text-sm`) on mobile to prevent iOS Safari zoom.
