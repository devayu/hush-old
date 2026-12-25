# End-to-end tests

Real browser, real `hush` command, real API and the production build of the dashboard, on a throwaway database. Mail, GitHub, the bot check and Vercel are stand-ins on this machine, so a run never reaches the internet.

**Something broken? Run this first.** It takes about a minute, half of it the build. A change is done when it is green.

```sh
bun run e2e            # from the repo root: builds the dashboard, then runs everything
bun run e2e outage     # one file
HUSH_E2E_PORT=3250 bun run e2e   # while another run has ports 3210 and 3211
```

First time only: `cd e2e && bun install && bun run browser`.

## Which file to look at

| what people say                                                               | file             |
| ----------------------------------------------------------------------------- | ---------------- |
| "API unreachable", slow or stuck pages, errors during an API deploy           | `outage`         |
| cannot create an account, no code by mail, bot check                          | `sign-up`        |
| `hush login` hangs, or its page won't connect the computer                    | `connect`        |
| cannot sign in, signed out by itself, wrong page after sign-in                | `sign-in`        |
| forgotten or changed password                                                 | `password`       |
| authenticator codes, backup codes, lost phone                                 | `authenticator`  |
| passkeys                                                                      | `passkey`        |
| Continue with GitHub, connect, disconnect                                     | `github`         |
| account still there after deleting it                                         | `delete-account` |
| guided setup                                                                  | `setup`          |
| project list, search, new environment, missing values                         | `projects`       |
| reveal, copy, edit, history, undo, wrong value in the app                     | `secrets`        |
| shared keys: linking, unlinking, replacing a value                            | `shared-keys`    |
| pasting a `.env` file                                                         | `import`         |
| token too strong, expired, revoked, alert mails                               | `tokens`         |
| someone sees data of someone else                                             | `isolation`      |
| who did what                                                                  | `audit`          |
| the `hush` command, its exit codes, work without a connection, install script | `cli`            |
| secrets not reaching Vercel, redeploy, connection lost                        | `vercel`         |
| the first-load animation covers the page, plays again, or never plays         | `intro`          |
| blocked scripts, sideways scrolling on a phone, dead links, theme             | `pages`          |

## When a test fails

1. The run prints a path to a `trace.md`, for example `.e2e/results/<test>/trace.md`. It lists every step, what changed on screen, browser errors and a screenshot.
2. Run only that file. If it passes alone and fails with the rest, it is a race: find the cause, do not add a wait.
3. The dashboard log is in `.e2e/logs/web.log`.

Everything green but production is broken? Then the difference is outside this repo: check `/healthz` of the API, the last deploy, and the settings of the hosts, the bot check and the mail service. Afterwards write the test that would have caught it.

## Writing one

- Test what a person needs, not how a page is built. Name the test after the promise it keeps.
- Do the action where people do it and check the result somewhere else: save in the dashboard, read with the API or the command.
- For each promise, one test for the normal way and one for the way it breaks (wrong password, someone else was first, connection gone).
- Every test makes its own account with `me` and shares nothing, so files run at the same time.
- Fixed a bug? Write the test first and see it fail.

`services/` holds the stand-ins and the breakable connection, `tests/support/` the shared steps.
