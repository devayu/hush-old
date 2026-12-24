import { account, expect, mailTo, signInForm, test } from "./support/fixtures.ts";

const NEW = "a brand new password";

test.describe("password", () => {
  test("a reset by email lets the owner back in and throws everyone else out", async ({
    app,
    browser,
    newToken,
    me,
    screen,
    services,
  }) => {
    const token = await newToken();
    await browser.clearCookies();
    await app.open("/login");
    await screen.getByRole("link", "Reset password").tap();
    await screen.getByRole("heading", "Reset your password").waitFor();
    await screen.getByLabel("Email").fill(me.email);
    await screen.getByRole("button", "Email me a code").tap();
    const { code } = await mailTo(services, me.email, "Reset your password");
    await screen.getByLabel("Emailed code").fill(code ?? "");
    await screen.getByLabel("New password").fill(NEW);
    await screen.getByRole("button", "Save password").tap();

    await expect(screen.getByRole("link", "hush projects")).toBeVisible();
    // The session, the API token and the old password from before are all dead.
    expect((await services.hush.call(me, "GET", "/v1/me")).status).toBe(401);
    expect((await services.hush.call(token, "GET", "/v1/me")).status).toBe(401);
    expect(await services.hush.canSignIn(me)).toBe(false);
    await services.hush.signInAgain({ ...me, password: NEW });
    await mailTo(services, me.email, "Your password was reset");
  });

  test("a wrong reset code changes nothing", async ({ app, screen, services }) => {
    const user = await services.hush.createUser("ana");
    await app.open("/login/reset");
    await screen.getByLabel("Email").fill(user.email);
    await screen.getByRole("button", "Email me a code").tap();
    const { code } = await mailTo(services, user.email, "Reset your password");
    await screen.getByLabel("Emailed code").fill(code === "000000" ? "111111" : "000000");
    await screen.getByLabel("New password").fill(NEW);
    await screen.getByRole("button", "Save password").tap();

    await expect(screen.getByText("Code is incorrect.")).toBeVisible();
    await services.hush.signInAgain(user);
  });

  test("asking for an unknown address does not say that it is unknown", async ({ app, screen, services }) => {
    await app.open("/login/reset");
    await screen.getByLabel("Email").fill("nobody@hush.test");
    await screen.getByRole("button", "Email me a code").tap();

    await expect(screen.getByText(/^If nobody@hush\.test has an account, a code is on its way/)).toBeVisible();
    expect(await services.hush.mail("nobody@hush.test")).toEqual([]);
  });

  test("changing it signs out other devices and keeps this one", async ({ app, me, newToken, screen, services }) => {
    const other = await services.hush.signInAgain(me);
    const token = await newToken();
    await app.open(`/${me.org}/tokens`);
    await account(screen, "Change password");
    const dialog = screen.getByRole("dialog", "Change password");
    await dialog.getByLabel("Current password").fill(me.password);
    await dialog.getByLabel("New password").fill(NEW);
    await dialog.getByLabel("Confirm new password").fill(NEW);
    await dialog.getByRole("button", "Change password").tap();

    await expect(screen.getByText(/Password changed\. Other devices are signed out\./)).toBeVisible();
    expect((await services.hush.call(other, "GET", "/v1/me")).status).toBe(401);
    // Tokens were not chosen, so a running deployment keeps working.
    expect((await services.hush.call(token, "GET", "/v1/me")).status).toBe(200);
    await app.open(`/${me.org}/tokens`);
    await expect(screen.getByRole("heading", "API tokens")).toBeVisible();
    await services.hush.signInAgain({ ...me, password: NEW });
  });

  test("changing it needs the current one, a long enough new one, and the same one twice", async ({
    app,
    me,
    screen,
    services,
  }) => {
    await app.open(`/${me.org}/tokens`);
    await account(screen, "Change password");
    const dialog = screen.getByRole("dialog", "Change password");
    const save = dialog.getByRole("button", "Change password");
    await dialog.getByLabel("Current password").fill("not-the-password");
    await dialog.getByLabel("New password").fill("too short");
    await dialog.getByLabel("Confirm new password").fill("too short");
    await save.tap();
    await expect(dialog.getByText("Use at least 12 characters.")).toBeVisible();

    await dialog.getByLabel("New password").fill(NEW);
    await dialog.getByLabel("Confirm new password").fill(`${NEW}!`);
    await save.tap();
    await expect(dialog.getByText(/match/)).toBeVisible();

    await dialog.getByLabel("Confirm new password").fill(NEW);
    await save.tap();
    await expect(dialog.getByText("Current password is incorrect.")).toBeVisible();
    await services.hush.signInAgain(me);
  });

  test("an administrator can set a new one, which ends old sessions", async ({ app, browser, screen, services }) => {
    const user = await services.hush.createUser("ana");
    await services.hush.admin(["set-password", "--email", user.email], `${NEW}\n`);
    await app.open("/login");
    await signInForm(screen, { email: user.email, password: NEW });
    await browser.waitForURL(/\/ana-/);
    expect((await services.hush.call(user, "GET", "/v1/me")).status).toBe(401);
  });
});
