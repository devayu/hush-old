import { WEB_PORT } from "../services/hush.ts";
import { account, expect, signInForm, test } from "./support/fixtures.ts";
import { playwright } from "./support/playwright.ts";

const WRONG = "Email or password is incorrect.";

test.describe("sign-in", () => {
  test("a visitor signs in and arrives at the page they asked for", async ({ app, browser, screen, services }) => {
    const user = await services.hush.createUser("ana");
    await app.open(`/${user.org}/tokens`);
    await browser.waitForURL(/\/login\?next=/);
    await signInForm(screen, user);

    await browser.waitForURL(`**/${user.org}/tokens`);
    await expect(screen.getByRole("heading", "API tokens")).toBeVisible();
  });

  for (const next of ["https://evil.example/", "//evil.example", "/\\evil.example", "javascript:alert(1)"]) {
    test(`a link cannot send people to ${next} after they sign in`, async ({ app, browser, screen, services }) => {
      const user = await services.hush.createUser("ana");
      await app.open(`/login?next=${encodeURIComponent(next)}`);
      await signInForm(screen, user);

      await expect(screen.getByRole("link", "hush projects")).toBeVisible();
      expect(new URL(await browser.url()).host).toBe(`localhost:${WEB_PORT}`);
    });
  }

  test("a wrong password and an unknown address get the same answer", async ({ app, browser, screen, services }) => {
    const user = await services.hush.createUser("ana");
    await app.open("/login");
    await signInForm(screen, { email: user.email, password: "not-the-password" });
    await expect(screen.getByText(WRONG)).toBeVisible();

    await browser.reload();
    await signInForm(screen, { email: "nobody@hush.test", password: "not-the-password" });
    await expect(screen.getByText(WRONG)).toBeVisible();
    expect((await browser.cookies("/")).map((c) => c.name)).not.toContain("hush.session_token");
  });

  for (const [path, label, button] of [
    ["/login", "Password", "Sign in"],
    ["/login/code", "Authenticator code", "Verify"],
  ] as const) {
    test(`${path} sent before its scripts have loaded keeps what was typed out of the address`, async ({
      app,
      browser,
      screen,
    }) => {
      await browser.route("**/_next/static/**/*.js", (route) => route.abort());
      await app.open(path);
      if (path === "/login") await screen.getByLabel("Email").fill("ana@hush.test");
      await screen.getByLabel(label).fill("123456");
      const { page } = playwright();
      const sent = page.waitForRequest((r) => r.isNavigationRequest());
      await screen.getByRole("button", button).tap();
      const request = await sent;
      expect(request.method()).toBe("POST");
      expect(new URL(request.url()).search).toBe("");
      // The page is still there to try again on.
      await page.waitForLoadState();
      await expect(screen.getByRole("button", button)).toBeVisible();
      expect(await browser.url()).not.toContain("123456");
    });
  }

  test("guessing stops after five tries, even with the right password", async ({ app, screen, services }) => {
    const user = await services.hush.createUser("ana");
    await app.open("/login");
    for (let i = 0; i < 5; i++) {
      await signInForm(screen, { email: user.email, password: `wrong-password-${i}` });
      await screen.getByText(WRONG).waitFor();
    }
    await signInForm(screen, user);

    await expect(screen.getByText(/Too many attempts\. Try again in/).first()).toBeVisible();
    // Someone elsewhere is not locked out by it.
    await services.hush.signInAgain(user);
  });

  test("a disabled account is thrown out and cannot come back", async ({ app, browser, me, screen, services }) => {
    await app.open(`/${me.org}/tokens`);
    await screen.getByRole("heading", "API tokens").waitFor();
    await services.hush.admin(["disable-user", "--email", me.email]);

    await browser.reload();
    await screen.getByRole("button", "Sign in").waitFor();
    await signInForm(screen, me);
    await expect(
      screen.getByText("This account is disabled. Ask the server administrator to re-enable it."),
    ).toBeVisible();
  });

  test("signing out ends the session for good, not only in this tab", async ({
    app,
    browser,
    me,
    screen,
    services,
  }) => {
    await app.open(`/${me.org}/tokens`);
    await account(screen, "Sign out");
    await browser.waitForURL(/\/login/);

    await app.open(`/${me.org}/tokens`);
    await expect(browser).toHaveURL(/\/login\?next=/);
    // A copy of the old cookie is worth nothing.
    expect((await services.hush.call(me, "GET", "/v1/me")).status).toBe(401);
  });

  test("every device that signs in is in the audit log with its address", async ({ me, services }) => {
    await services.hush.signInAgain(me);
    const { body } = await services.hush.call(me, "GET", `/v1/orgs/${me.org}/audit`);
    const logins = (body as { events: { action: string; ip: string }[] }).events.filter(
      (e) => e.action === "auth.login",
    );
    expect(new Set(logins.map((e) => e.ip)).size).toBe(2);
  });
});
