import { account, expect, mailTo, test } from "./support/fixtures.ts";
import { playwright } from "./support/playwright.ts";

/** Gives the browser a built-in security key that always recognises its owner. */
async function plugInKey() {
  const { context, page } = playwright();
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

test.describe("passkey", () => {
  test("it signs in without a password and confirms a reveal, until it is removed", async ({
    app,
    browser,
    me,
    newProject,
    screen,
    services,
  }) => {
    const project = await newProject({ dev: { API_KEY: "opened-with-a-passkey" } });
    await app.open(`/${me.org}`);
    await plugInKey();
    await account(screen, "Add a passkey");
    const dialog = screen.getByRole("dialog");
    await dialog.getByRole("button", "Add a passkey").tap();
    await dialog.getByLabel("Your password").fill(me.password);
    await dialog.getByRole("button", "Add passkey").tap();
    await expect(dialog.getByRole("list", "Your passkeys").getByRole("listitem")).toHaveCount(1);
    await mailTo(services, me.email, "Passkey added");

    await browser.clearCookies();
    await app.open(`/login?next=/${me.org}/${project.slug}/dev`);
    await screen.getByRole("button", "Sign in with a passkey").tap();
    await screen.getByRole("button", "Show value of API_KEY").tap();
    await dialog.getByRole("button", "Use a passkey instead").tap();
    await dialog.getByText("Confirmed with your passkey.").waitFor();
    await dialog.getByRole("button", "Confirm").tap();
    await expect(screen.getByText("opened-with-a-passkey")).toBeVisible();

    await account(screen, /^Passkeys/);
    await dialog.getByRole("button", /^Remove /).tap();
    await dialog.getByLabel("Your password").fill(me.password);
    await dialog.getByRole("button", "Remove passkey").tap();
    await expect(dialog.getByText("You have no passkeys yet.")).toBeVisible();

    await browser.clearCookies();
    await app.open("/login");
    await screen.getByRole("button", "Sign in with a passkey").tap();
    await expect(
      screen.getByText("That passkey no longer works for hush. Sign in another way, then add a new one."),
    ).toBeVisible();
  });

  test("adding one needs the password, so a stolen session cannot leave a key behind", async ({
    app,
    me,
    screen,
    services,
  }) => {
    await app.open(`/${me.org}`);
    await plugInKey();
    await account(screen, "Add a passkey");
    const dialog = screen.getByRole("dialog");
    await dialog.getByRole("button", "Add a passkey").tap();
    await dialog.getByLabel("Your password").fill("not-the-password");
    await dialog.getByRole("button", "Add passkey").tap();

    await expect(dialog.getByText("Password is incorrect.")).toBeVisible();
    expect((await services.hush.call(me, "GET", "/v1/me/passkeys")).body).toEqual({ passkeys: [] });
  });
});
