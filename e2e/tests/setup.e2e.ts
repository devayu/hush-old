import { expect, test } from "./support/fixtures.ts";

test.describe("guided setup", () => {
  test("from an empty account to a running app", async ({ app, browser, computer, copied, me, screen, services }) => {
    await app.open("/");
    await browser.waitForURL(`**/${me.org}?setup`);
    await screen.getByLabel("Name").fill("Shop");
    await screen.getByRole("button", "Create project").tap();

    await screen.getByLabel(".env contents").fill("DATABASE_URL=postgres://shop\nSTRIPE_KEY=sk_1");
    await screen.getByRole("button", "Import 2 secrets to dev").tap();

    await screen.getByRole("heading", "Connect your computer").waitFor();
    await screen.getByLabel("Your password").fill(me.password);
    await screen.getByRole("button", "Create token").tap();
    await screen.getByRole("button", "Copy token").tap();
    await expect.poll(copied).toMatch(/^hush_/);

    // On the computer: exactly the commands the page shows.
    const input = `${await copied()}\n`;
    const login = await computer.hush(["login", "--api", services.hush.apiUrl], { input });
    expect(login.stderr).toContain(`Logged in to ${services.hush.apiUrl} as ${me.email}`);
    await screen.getByText("Connected with", { exact: false }).waitFor({ timeout: 20_000 });
    await screen.getByRole("button", "Continue").tap();
    await screen.getByRole("heading", "Run your app").waitFor();
    await screen.getByRole("radio", "By hand").tap();
    await expect(screen.getByText("hush init -p shop -e dev", { exact: false }).first()).toBeVisible();
    expect((await computer.hush(["init", "-p", "shop", "-e", "dev"])).code).toBe(0);
    const ran = await computer.hush(["run", "--", "node", "-p", "process.env.DATABASE_URL"]);
    expect(ran.stdout.trim()).toBe("postgres://shop");

    await screen.getByRole("button", "Finish setup").tap();
    await browser.waitForURL(`**/${me.org}/shop`);
    // It does not come back.
    await app.open(`/${me.org}`);
    await expect(screen.getByRole("link", /Shop/)).toBeVisible();
    await expect(screen.getByRole("region", "Guided setup")).toHaveCount(0);
  });

  test("it can be left and picked up at the next open step", async ({ app, me, screen, services }) => {
    await services.hush.call(me, "POST", `/v1/orgs/${me.org}/projects`, { slug: "shop", name: "Shop" });
    await app.open(`/${me.org}`);
    const strip = screen.getByRole("region", "Guided setup");
    await expect(strip.getByText("Setup: 1 of 4 done")).toBeVisible();
    await expect(strip.getByText("Next: Add your secrets")).toBeVisible();
    await strip.getByRole("link", "Continue").tap();
    await expect(screen.getByLabel(".env contents")).toBeVisible();
    await screen.getByRole("button", "Skip setup").tap();
    await expect(screen.getByRole("heading", "Projects")).toBeVisible();
    await expect(strip).toHaveCount(0);
  });

  test("someone who skips it with nothing made is not sent back into it", async ({ app, browser, me, screen }) => {
    await app.open(`/${me.org}`);
    await screen.getByRole("button", "Skip setup").tap();
    await expect(screen.getByRole("heading", "No projects yet")).toBeVisible();
    await browser.reload();
    await expect(screen.getByRole("heading", "No projects yet")).toBeVisible();
    await screen.getByRole("link", "Use the guided setup").tap();
    await expect(screen.getByRole("heading", "Set up hush")).toBeVisible();
  });
});
