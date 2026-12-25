import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { App, Screen } from "e2e";
import type { Computer } from "./support/computer.ts";
import { expect, signInForm, test, unique } from "./support/fixtures.ts";

/** Runs `hush login` and opens the page it names. */
async function ask(computer: Computer, app: App) {
  const login = computer.login();
  const url = await login.said(/(https?:\/\/\S+\/connect\S+)/);
  const code = await login.said(/this code: ([A-Z-]+)/);
  await app.open(new URL(url).pathname + new URL(url).search);
  return { login, url, code };
}

const approve = async (screen: Screen, password: string) => {
  await screen.getByLabel("Your password").fill(password);
  await screen.getByRole("button", "Connect computer").tap();
};

test.describe("hush login", () => {
  test("signs in a computer that has never seen a token", async ({ app, computer, me, newProject, screen }) => {
    const { slug } = await newProject({ dev: { API_KEY: "1" } });
    const { login, code } = await ask(computer, app);
    await expect(screen.getByLabel(`Code ${code}`)).toBeVisible();
    await expect(screen.getByText(me.email)).toBeVisible();
    await approve(screen, me.password);
    await expect(screen.getByText("Computer connected")).toBeVisible();

    const { code: exit, output } = await login.done;
    expect(exit).toBe(0);
    expect(output).toContain(`as ${me.email}`);
    expect(output).not.toMatch(/hush_[A-Za-z0-9]/);
    expect(await readFile(join(computer.home, ".config/hush/credentials.json"), "utf8")).not.toContain("hush_");
    const got = await computer.hushWithCache(["get", "API_KEY", "-p", slug, "-e", "dev"]);
    expect(got.stdout.trim()).toBe("1");
  });

  test("a wrong password connects nothing", async ({ app, computer, me, screen }) => {
    const { login } = await ask(computer, app);
    await approve(screen, "not the password");
    await expect(screen.getByText("Password is incorrect.")).toBeVisible();
    await approve(screen, me.password);
    await expect(screen.getByText("Computer connected")).toBeVisible();
    expect((await login.done).code).toBe(0);
  });

  test("refusing leaves the computer without access, and the page can't be used again", async ({
    app,
    browser,
    computer,
    me,
    screen,
  }) => {
    const { login } = await ask(computer, app);
    await screen.getByRole("button", "Refuse").tap();
    await expect(screen.getByText("Request refused")).toBeVisible();
    const { code, output } = await login.done;
    expect(code).toBe(3);
    expect(output).toContain("you refused this sign-in");
    expect((await computer.hushWithCache(["whoami"])).stdout).not.toContain(me.email);

    await browser.reload();
    await expect(screen.getByText(/Already answered|This request has expired/)).toBeVisible();
    await expect(screen.getByRole("button", "Connect computer")).toHaveCount(0);
  });

  test("an unknown request offers nothing to approve", async ({ app, me, screen }) => {
    expect(me.email).toBeTruthy();
    await app.open(`/connect?request=${unique("nothing")}`);
    await expect(screen.getByText("This request has expired")).toBeVisible();
    await expect(screen.getByRole("button", "Connect computer")).toHaveCount(0);
  });

  test("someone signed out signs in first and comes back to the request", async ({
    app,
    browser,
    computer,
    me,
    screen,
  }) => {
    await browser.clearCookies();
    const { login, code } = await ask(computer, app);
    await signInForm(screen, me);
    await expect(screen.getByLabel(`Code ${code}`)).toBeVisible();
    await approve(screen, me.password);
    await expect(screen.getByText("Computer connected")).toBeVisible();
    expect((await login.done).code).toBe(0);
  });
});
