import { botCheck, expect, mailTo, signInForm, test, unique } from "./support/fixtures.ts";

const PASSWORD = "twelve chars";
const VERIFY = "Confirm your email";
const address = () => `${unique("new")}@hush.test`;

test.describe("sign-up", () => {
  test("a new person confirms their email and lands in the guided setup", async ({
    app,
    browser,
    screen,
    services,
  }) => {
    const email = address();
    await botCheck(browser, "human");
    await app.open("/login/sign-up");
    await screen.getByLabel("Email").fill(email);
    await screen.getByLabel("Password").fill(PASSWORD);
    await screen.getByRole("button", "Create account").tap();

    const { code } = await mailTo(services, email, VERIFY);
    await screen.getByLabel("Emailed code").fill(code ?? "");
    await screen.getByRole("button", "Confirm email").tap();

    await expect(screen.getByRole("heading", "Set up hush")).toBeVisible();
    await expect(screen.getByRole("heading", "Connect your computer")).toBeVisible();
  });

  test("a wrong code is refused and the right one still works", async ({ app, browser, screen, services }) => {
    const email = address();
    await botCheck(browser, "human");
    await app.open("/login/sign-up");
    await screen.getByLabel("Email").fill(email);
    await screen.getByLabel("Password").fill(PASSWORD);
    await screen.getByRole("button", "Create account").tap();
    const { code } = await mailTo(services, email, VERIFY);

    await screen.getByLabel("Emailed code").fill(code === "000000" ? "111111" : "000000");
    await screen.getByRole("button", "Confirm email").tap();
    await expect(screen.getByText("Code is incorrect.")).toBeVisible();

    // Pasted the way some mail apps show it.
    await screen.getByLabel("Emailed code").fill(`${code?.slice(0, 3)} ${code?.slice(3)}`);
    await screen.getByRole("button", "Confirm email").tap();
    await expect(screen.getByRole("heading", "Set up hush")).toBeVisible();
  });

  test("someone who left before the code can sign in and finish", async ({ app, browser, screen, services }) => {
    const email = address();
    await botCheck(browser, "human");
    await app.open("/login/sign-up");
    await screen.getByLabel("Email").fill(email);
    await screen.getByLabel("Password").fill(PASSWORD);
    await screen.getByRole("button", "Create account").tap();
    await screen.getByRole("heading", "Check your email").waitFor();

    await app.open("/login");
    await signInForm(screen, { email, password: PASSWORD });
    await screen.getByLabel("Emailed code").waitFor();
    const { code } = await mailTo(services, email, VERIFY);
    await screen.getByLabel("Emailed code").fill(code ?? "");
    await screen.getByRole("button", "Confirm email").tap();

    await expect(screen.getByRole("heading", "Set up hush")).toBeVisible();
  });

  test("a taken address looks like a new one, and only its owner is told", async ({
    app,
    browser,
    screen,
    services,
  }) => {
    const owner = await services.hush.createUser("owner");
    await botCheck(browser, "human");
    await app.open("/login/sign-up");
    await screen.getByLabel("Email").fill(owner.email);
    await screen.getByLabel("Password").fill(PASSWORD);
    await screen.getByRole("button", "Create account").tap();

    await expect(screen.getByRole("heading", "Check your email")).toBeVisible();
    await mailTo(services, owner.email, "You already have an account");
    expect((await services.hush.mail(owner.email)).filter((m) => m.code)).toEqual([]);
    // The owner's own password still is the password.
    await services.hush.signInAgain(owner);
  });

  test("a bad address and an 11 character password are caught before anything is sent", async ({
    app,
    browser,
    screen,
  }) => {
    let sent = 0;
    await botCheck(browser, "human");
    await browser.route("**/api/auth/sign-up/**", (route) => {
      sent++;
      return route.abort();
    });
    await app.open("/login/sign-up");
    await screen.getByLabel("Email").fill("not-an-address");
    await screen.getByLabel("Password").fill("elevenchars");
    await screen.getByRole("button", "Create account").tap();

    await expect(screen.getByText("Enter an email like you@domain.dev.")).toBeVisible();
    await expect(screen.getByText("Use at least 12 characters.")).toBeVisible();
    await expect(screen.getByLabel("Email")).toBeFocused();
    expect(sent).toBe(0);
  });

  for (const [who, answer, message] of [
    ["a robot", "robot", "The bot check didn't pass. Try again."],
    [
      "a browser that blocks Cloudflare",
      null,
      "The bot check didn't finish. If you block scripts, allow this page, then try again.",
    ],
  ] as const) {
    test(`${who} gets no account and a way forward`, async ({ app, browser, screen, services }) => {
      const email = address();
      await botCheck(browser, answer);
      await app.open("/login/sign-up");
      await screen.getByLabel("Email").fill(email);
      await screen.getByLabel("Password").fill(PASSWORD);
      await screen.getByRole("button", "Create account").tap();

      await expect(screen.getByText(message)).toBeVisible();
      await expect(screen.getByRole("button", "Create account")).toBeEnabled();
      expect(await services.hush.mail(email)).toEqual([]);
    });
  }
});
