import { account, expect, mailTo, test } from "./support/fixtures.ts";

test.describe("deleting an account", () => {
  test("takes the secrets, tokens and sign-in with it", async ({ app, me, newProject, screen, services }) => {
    const project = await newProject({ dev: { API_KEY: "gone" } });
    await app.open(`/${me.org}`);
    await account(screen, "Delete account");
    const dialog = screen.getByRole("dialog");
    await dialog.getByLabel("Your password").fill(me.password);
    await dialog.getByRole("button", "Delete account").tap();

    await expect(screen.getByRole("heading", "Your account is deleted")).toBeVisible();
    expect((await services.hush.call(project.token, "GET", "/v1/me")).status).toBe(401);
    expect(await services.hush.canSignIn(me)).toBe(false);
    await mailTo(services, me.email, "Your account was deleted");
  });

  test("a wrong password deletes nothing", async ({ app, me, newProject, screen }) => {
    const project = await newProject({ dev: { API_KEY: "kept" } });
    await app.open(`/${me.org}`);
    await account(screen, "Delete account");
    const dialog = screen.getByRole("dialog");
    await dialog.getByLabel("Your password").fill("not-the-password");
    await dialog.getByRole("button", "Delete account").tap();

    await expect(dialog.getByText("Password is incorrect.")).toBeVisible();
    expect(await project.read()).toEqual({ API_KEY: "kept" });
  });
});
