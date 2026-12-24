import type { Screen } from "e2e";
import { account, expect, mailTo, signInForm, test, type User } from "./support/fixtures.ts";
import { totp } from "./support/totp.ts";

/** Turns the authenticator on and returns its key and the backup codes. */
async function turnOn(screen: Screen, me: User) {
  await account(screen, "Set up authenticator");
  const dialog = screen.getByRole("dialog");
  await dialog.getByLabel("Your password").fill(me.password);
  await dialog.getByRole("button", "Continue").tap();
  const secret = (await dialog.getByText(/^[A-Z2-7\s]{16,}$/).textContent()) ?? "";
  await dialog.getByRole("textbox").fill(totp(secret));
  await dialog.getByRole("button", "Turn on").tap();
  const list = dialog.getByLabel("Backup codes");
  const codes = ((await list.textContent()) ?? "").match(/[\w]{5}-[\w]{5}/g) ?? [];
  await dialog.getByRole("button", "Copy codes").tap();
  await dialog.getByRole("button", "Done").tap();
  return { secret, codes };
}

test.describe("authenticator", () => {
  test("after it is on, a password alone does not sign in", async ({ app, browser, me, screen, services }) => {
    const other = await services.hush.signInAgain(me);
    await app.open(`/${me.org}`);
    const { secret } = await turnOn(screen, me);
    await mailTo(services, me.email, "Authenticator turned on");
    // A session from before never proved the second factor.
    expect((await services.hush.call(other, "GET", "/v1/me")).status).toBe(401);

    await browser.clearCookies();
    await app.open(`/${me.org}/tokens`);
    await signInForm(screen, me);
    await screen.getByRole("heading", "Enter your code").waitFor();
    await screen.getByLabel("Authenticator code").fill("000000");
    await screen.getByRole("button", "Verify").tap();
    await expect(screen.getByText("Code is incorrect. Try the one your app shows now.")).toBeVisible();

    await screen.getByLabel("Authenticator code").fill(totp(secret, 1));
    await screen.getByRole("button", "Verify").tap();
    await expect(screen.getByRole("heading", "API tokens")).toBeVisible();
  });

  test("a backup code works once", async ({ app, browser, me, screen }) => {
    await app.open(`/${me.org}`);
    const { codes } = await turnOn(screen, me);
    expect(codes.length).toBeGreaterThanOrEqual(8);
    const useCode = async () => {
      await browser.clearCookies();
      await app.open("/login");
      await signInForm(screen, me);
      await screen.getByRole("button", "Use a backup code").tap();
      await screen.getByLabel("Backup code").fill(codes[1] ?? "");
      await screen.getByRole("button", "Verify").tap();
    };

    await useCode();
    await expect(screen.getByRole("link", "hush projects")).toBeVisible();
    await useCode();
    await expect(screen.getByText("Backup code is incorrect or already used.")).toBeVisible();
  });

  test("a new API token then asks for a code instead of the password", async ({ app, me, screen, services }) => {
    await app.open(`/${me.org}/tokens`);
    const { secret } = await turnOn(screen, me);
    await screen.getByRole("button", "Create token").first().tap();
    const panel = screen.getByRole("region", "Create token");
    await panel.getByLabel("Name").fill("laptop");
    await expect(panel.getByLabel("Your password")).toBeHidden();
    await panel.getByLabel("Authenticator code").fill(totp(secret, 1));
    await panel.getByRole("button", "Create token").tap();
    await expect(screen.getByRole("heading", "laptop is ready")).toBeVisible();

    // The password is not a way round it.
    const { status } = await services.hush.call(me, "POST", `/v1/orgs/${me.org}/tokens`, {
      name: "sneaky",
      scope: "read",
      password: me.password,
    });
    expect(status).toBeGreaterThanOrEqual(400);
  });

  test("a lost phone: the administrator can remove it, and the password works again", async ({
    app,
    browser,
    me,
    screen,
    services,
  }) => {
    await app.open(`/${me.org}`);
    await turnOn(screen, me);
    await services.hush.admin(["reset-2fa", "--email", me.email]);

    await browser.clearCookies();
    await app.open("/login");
    await signInForm(screen, me);
    await expect(screen.getByRole("link", "hush projects")).toBeVisible();
  });
});
