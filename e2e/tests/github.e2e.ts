import { randomInt } from "node:crypto";
import type { Browser } from "@e2e-dev/web";
import { account, expect, mailTo, test, unique } from "./support/fixtures.ts";

type Profile = { id: number; login: string; email: string; verified: boolean };
const newProfile = (email = `${unique("octo")}@hush.test`, verified = true): Profile => ({
  id: randomInt(1, 2 ** 40),
  login: "octo",
  email,
  verified,
});

/** Stands in for the page on github.com where people approve hush. `null` is someone who says no. */
async function onGithub(browser: Browser, profile: Profile | null) {
  await browser.route("https://github.com/login/oauth/authorize**", (route) => {
    const asked = new URL(route.request.url).searchParams;
    const back = new URL(asked.get("redirect_uri") ?? "");
    back.searchParams.set("state", asked.get("state") ?? "");
    if (profile) back.searchParams.set("code", Buffer.from(JSON.stringify(profile)).toString("base64url"));
    else back.searchParams.set("error", "access_denied");
    return route.fulfill({
      contentType: "text/html",
      body: `<script>location.replace(${JSON.stringify(back.href)})</script>`,
    });
  });
}

test.describe("GitHub", () => {
  test("a new person gets an account, and the same person gets it back next time", async ({ app, browser, screen }) => {
    await onGithub(browser, newProfile());
    await app.open("/login");
    await screen.getByRole("button", "Continue with GitHub").tap();
    await screen.getByRole("button", "Skip this step").tap();
    await screen.getByLabel("Name").fill("Kept");
    await screen.getByRole("button", "Create project").tap();
    await screen.getByLabel(".env contents").waitFor();

    await browser.clearCookies();
    await app.open("/login");
    await screen.getByRole("button", "Continue with GitHub").tap();
    await browser.waitForURL(/\/octo-/);
    await app.open("/");
    await expect(screen.getByRole("link", /Kept/)).toBeVisible();
  });

  test("it cannot take over an account that only shares its address", async ({ app, browser, screen, services }) => {
    const owner = await services.hush.createUser("owner");
    await onGithub(browser, newProfile(owner.email));
    await app.open("/login");
    await screen.getByRole("button", "Continue with GitHub").tap();

    await browser.waitForURL(/\/login/);
    await expect(screen.getByRole("alert").filter({ hasText: /\w/ }).first()).toBeVisible();
    await expect(screen.getByRole("button", "Sign in")).toBeVisible();
    expect((await browser.cookies("/")).map((c) => c.name)).not.toContain("hush.session_token");
  });

  for (const [who, profile] of [
    ["someone who says no on GitHub", null],
    ["a GitHub account with an unconfirmed address", newProfile(undefined, false)],
  ] as const) {
    test(`${who} is back at sign-in with a reason`, async ({ app, browser, screen }) => {
      await onGithub(browser, profile);
      await app.open("/login");
      await screen.getByRole("button", "Continue with GitHub").tap();

      await browser.waitForURL(/\/login/);
      await expect(
        screen
          .getByRole("alert")
          .filter({ hasText: /GitHub/ })
          .first(),
      ).toBeVisible();
    });
  }

  test("connecting it to an account needs the password, and disconnecting closes that way in", async ({
    app,
    browser,
    me,
    screen,
    services,
  }) => {
    await onGithub(browser, newProfile());
    await app.open(`/${me.org}`);
    await account(screen, "Connect GitHub");
    const dialog = screen.getByRole("dialog");
    await dialog.getByRole("button", "Connect GitHub").tap();
    await expect(dialog.getByText("Enter your password.")).toBeVisible();
    await dialog.getByLabel("Your password").fill(me.password);
    await dialog.getByRole("button", "Connect GitHub").tap();
    await expect(screen.getByText("GitHub connected.")).toBeVisible();
    await mailTo(services, me.email, "GitHub connected");

    await browser.clearCookies();
    await app.open("/login");
    await screen.getByRole("button", "Continue with GitHub").tap();
    await browser.waitForURL(`**/${me.org}**`);

    await account(screen, /^GitHub/);
    await dialog.getByLabel("Your password").fill(me.password);
    await dialog.getByRole("button", "Disconnect GitHub").tap();
    await expect(screen.getByText("GitHub disconnected.")).toBeVisible();
    expect((await services.hush.call(me, "GET", "/v1/me")).body).toMatchObject({ security: { github: false } });
  });
});
