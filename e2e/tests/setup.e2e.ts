import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "./support/fixtures.ts";

test.describe("guided setup", () => {
  test("from an empty account to a running app, with two commands", async ({
    app,
    browser,
    computer,
    me,
    screen,
    services: { hush },
  }) => {
    await app.open("/");
    await browser.waitForURL(`**/${me.org}?setup`);
    await expect(screen.getByRole("heading", "Connect your computer")).toBeVisible();
    await expect(screen.getByText("Waiting for your computer to sign in…")).toBeVisible();

    const login = computer.login();
    const id = new URL(await login.said(/(https?:\/\/\S+\/connect\S+)/)).searchParams.get("request");
    // The page of `hush login` has tests of its own. This one stays on the setup.
    const approve = `/v1/orgs/${me.org}/cli-logins/${id}/approve`;
    expect((await hush.call(me, "POST", approve, { scope: "write", password: me.password })).status).toBeLessThan(300);
    expect((await login.done).code).toBe(0);
    await screen.getByText("Connected:", { exact: false }).waitFor({ timeout: 20_000 });
    await screen.getByRole("button", "Continue").tap();

    await expect(screen.getByRole("heading", "Bring in your keys")).toBeVisible();
    await expect(screen.getByText("Waiting for your first project…")).toBeVisible();
    await writeFile(join(computer.app, ".env.local"), "DATABASE_URL=postgres://shop\nSTRIPE_KEY=sk_1\n");
    expect((await computer.hushWithCache(["up", "-y", "-p", "shop"])).code).toBe(0);
    await screen.getByText("in shop.", { exact: false }).waitFor({ timeout: 20_000 });
    await screen.getByRole("button", "Continue").tap();

    await expect(screen.getByRole("heading", "Run your app")).toBeVisible();
    await expect(screen.getByText("hush run -- npm run dev")).toBeVisible();
    const ran = await computer.hushWithCache(["run", "--", "node", "-p", "process.env.DATABASE_URL"]);
    expect(ran.stdout.trim()).toBe("postgres://shop");

    await screen.getByRole("button", "Finish setup").tap();
    await browser.waitForURL(`**/${me.org}/shop`);
    // It does not come back.
    await app.open(`/${me.org}`);
    await expect(screen.getByRole("link", /shop/)).toBeVisible();
    await expect(screen.getByRole("region", "Guided setup")).toHaveCount(0);
  });

  test("without a computer it works in the browser, and can be picked up later", async ({ app, me, screen }) => {
    await app.open(`/${me.org}?setup`);
    await screen.getByRole("button", "Skip this step").tap();
    await screen.getByRole("radio", "All of them").tap();
    await expect(screen.getByText("Connect your computer first, or do it in the browser.")).toBeVisible();
    await screen.getByRole("radio", "In the browser").tap();
    await screen.getByLabel("Name").fill("Shop");
    await screen.getByRole("button", "Create project").tap();
    await screen.getByLabel(".env contents").fill("DATABASE_URL=postgres://shop\nSTRIPE_KEY=sk_1");
    await screen.getByRole("button", "Import 2 secrets to dev").tap();
    await expect(screen.getByRole("heading", "Connect your computer")).toBeVisible();
    await screen.getByRole("button", "Skip this step").tap();
    await expect(screen.getByText("hush init -p shop -e dev", { exact: false }).first()).toBeVisible();

    await app.open(`/${me.org}`);
    const strip = screen.getByRole("region", "Guided setup");
    await expect(strip.getByText("Setup: 1 of 3 done")).toBeVisible();
    await expect(strip.getByText("Next: Connect your computer")).toBeVisible();
    await strip.getByRole("link", "Continue").tap();
    await expect(screen.getByRole("heading", "Connect your computer")).toBeVisible();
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
