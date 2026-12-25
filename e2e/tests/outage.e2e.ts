import { setTimeout } from "node:timers/promises";
import type { Screen } from "e2e";
import { confirmWithPassword, expect, test } from "./support/fixtures.ts";

/**
 * What the dashboard does when the way to the API breaks. This file has its own dashboard, behind a relay that
 * can break in the ways seen in production. Start here when hush says "API unreachable".
 */
test.describe("when the API is away", () => {
  test.beforeEach(({ services }) => services.hush.setFlaky("up"));
  test.afterEach(({ services }) => services.hush.setFlaky("up"));

  const readout = (screen: Screen) => screen.getByText(/^API · /);

  test("connections that died quietly do not show: every page still opens, and fast", async ({
    app,
    me,
    newProject,
    screen,
    services: { hush },
  }) => {
    const project = await newProject({ dev: { API_KEY: "1" } });
    const page = `${hush.flakyWebUrl}/${me.org}/${project.slug}/dev`;
    for (let i = 0; i < 3; i++) {
      await app.open(page);
      await screen.getByRole("button", "Show value of API_KEY").waitFor();
      await readout(screen).waitFor();
      await hush.setFlaky("stalled");
      const before = Date.now();
      await app.open(page);
      await expect(screen.getByRole("button", "Show value of API_KEY")).toBeVisible();
      await expect(readout(screen)).toBeVisible();
      expect(Date.now() - before).toBeLessThan(5_000);
      await hush.setFlaky("up");
    }
  });

  test("a save over a dead connection arrives once", async ({ app, me, newProject, screen, services: { hush } }) => {
    const project = await newProject({ dev: { API_KEY: "1" } });
    await app.open(`${hush.flakyWebUrl}/${me.org}/${project.slug}/dev`);
    await screen.getByRole("button", "Add secret").tap();
    await screen.getByLabel("Key").fill("NEW_KEY");
    await screen.getByLabel("Value").fill("saved");
    await hush.setFlaky("stalled");
    await screen.getByRole("button", "Add to dev").tap();
    await expect(screen.getByRole("button", "Show value of NEW_KEY")).toBeVisible();
    const path = `/v1/orgs/${me.org}/projects/${project.slug}/envs/dev/secrets`;
    const { body } = await hush.call(project.token, "GET", path);
    const { secrets } = body as { secrets: { key: string; version: number }[] };
    expect(secrets.find((s) => s.key === "NEW_KEY")?.version).toBe(1);
  });

  for (const [mode, seconds] of [
    ["down", 10],
    ["silent", 12],
  ] as const) {
    test(`an API that is ${mode} is named within ${seconds} seconds, and the page opens by itself afterwards`, async ({
      app,
      me,
      newProject,
      screen,
      services: { hush },
    }) => {
      const project = await newProject({ dev: { API_KEY: "1" } });
      const page = `${hush.flakyWebUrl}/${me.org}/${project.slug}/dev`;
      await hush.setFlaky(mode);
      const before = Date.now();
      await app.open(page);
      await screen.getByRole("heading", "API unreachable").waitFor({ timeout: 20_000 });
      expect(Date.now() - before).toBeLessThan(seconds * 1000);
      // Not signed out, not "not found": nothing is wrong with the account or the project.
      await expect(screen.getByRole("button", "Sign in")).toHaveCount(0);

      await hush.setFlaky("up");
      await expect(screen.getByRole("button", "Show value of API_KEY")).toBeVisible({ timeout: 12_000 });
      await expect(readout(screen)).toBeVisible();
    });
  }

  test("a new version of the API that takes five seconds to start is a slower page, not an error", async ({
    app,
    me,
    newProject,
    screen,
    services: { hush },
  }) => {
    const project = await newProject({ dev: { API_KEY: "1" } });
    await hush.setFlaky("restarting");
    const back = setTimeout(5_000).then(() => hush.setFlaky("up"));
    await app.open(`${hush.flakyWebUrl}/${me.org}/${project.slug}/dev`);
    await screen.getByRole("button", "Show value of API_KEY").waitFor({ timeout: 15_000 });
    await back;
    await expect(readout(screen)).toBeVisible();

    // A save asks for the key to seal with first, so it waits as well and is then sent once.
    await screen.getByRole("button", "Add secret").tap();
    await screen.getByLabel("Key").fill("NEW_KEY");
    await screen.getByLabel("Value").fill("saved");
    await hush.setFlaky("restarting");
    const backAgain = setTimeout(4_000).then(() => hush.setFlaky("up"));
    await screen.getByRole("button", "Add to dev").tap();
    await screen.getByRole("button", "Show value of NEW_KEY").waitFor({ timeout: 15_000 });
    await backAgain;
    await expect(screen.getByText(/API unreachable|Couldn't reach/)).toHaveCount(0);
    expect(await project.read()).toEqual({ API_KEY: "1", NEW_KEY: "saved" });
  });

  test("a slow first page shows its outline, the same one for every project", async ({
    app,
    browser,
    me,
    newProject,
    screen,
    services: { hush },
  }) => {
    const small = await newProject({ dev: { API_KEY: "1" } });
    const big = await newProject({ dev: { A_VERY_LONG_NAME_FOR_A_KEY: "long".repeat(50), B_KEY: "2", C_KEY: "3" } });
    const outlines: string[] = [];
    await browser.goto("/icon.svg"); // The tab exists only after the first page.
    for (const { slug } of [small, big]) {
      await hush.setFlaky("restarting");
      const opened = app.open(`${hush.flakyWebUrl}/${me.org}/${slug}/dev`);
      await expect(screen.getByText("Loading", { exact: true })).toHaveCount(1);
      outlines.push(await browser.evaluate(() => document.querySelector("main")?.innerHTML ?? ""));
      await hush.setFlaky("up");
      await opened;
      await screen.getByRole("heading", slug).waitFor({ timeout: 15_000 });
      await expect(screen.getByText("Loading", { exact: true })).toHaveCount(0);
    }
    expect(outlines[0]).toContain("dither-25");
    expect(outlines[0]).not.toMatch(/API_KEY|1 secret/);
    expect(outlines[1]).toBe(outlines[0]);
  });

  test("a value hides as soon as another page is asked for, however long that page takes", async ({
    app,
    me,
    newProject,
    screen,
    services: { hush },
  }) => {
    const project = await newProject({ dev: { API_KEY: "open-value" } });
    await app.open(`${hush.flakyWebUrl}/${me.org}/${project.slug}/dev`);
    await screen.getByRole("button", "Show value of API_KEY").tap();
    await confirmWithPassword(screen, me.password);
    await expect(screen.getByText("open-value")).toBeVisible();
    await hush.setFlaky("silent");
    await screen.getByRole("link", "Audit log").tap();
    await expect(screen.getByText("open-value")).toHaveCount(0, { timeout: 1_000 });
    // Still the old page: it says so to a screen reader, and stays in view.
    await expect(screen.getByRole("button", "Show value of API_KEY")).toBeVisible();
    await expect(screen.getByRole("link", "Projects", { exact: true })).toHaveAttribute("aria-current", "page");
  });

  test("losing it halfway keeps the page and what was typed, and stops changes", async ({
    app,
    me,
    newProject,
    screen,
    services: { hush },
  }) => {
    const project = await newProject({ dev: { API_KEY: "1" } });
    await app.open(`${hush.flakyWebUrl}/${me.org}/${project.slug}/dev`);
    await screen.getByRole("button", "Add secret").tap();
    await screen.getByLabel("Key").fill("NEW_KEY");
    await screen.getByLabel("Value").fill("typed");
    await hush.setFlaky("down");
    await screen.getByRole("button", "Add to dev").tap();
    await expect(screen.getByText("Couldn't reach the hush API. Nothing was changed.")).toBeVisible({
      timeout: 12_000,
    });
    await expect(screen.getByText("API unreachable")).toBeVisible({ timeout: 12_000 });
    await expect(screen.getByLabel("Value")).toHaveValue("typed");
    await expect(screen.getByRole("button", "Import .env")).toHaveAttribute("aria-disabled", "true");
    expect(await project.read()).toEqual({ API_KEY: "1" });

    await hush.setFlaky("up");
    await screen.getByRole("region", "API status").getByRole("button", "Retry now").tap();
    await expect(readout(screen)).toBeVisible();
    await screen.getByRole("button", "Add to dev").tap();
    await expect(screen.getByRole("button", "Show value of NEW_KEY")).toBeVisible();
    expect(await project.read()).toEqual({ API_KEY: "1", NEW_KEY: "typed" });
  });

  test("an API that cannot decrypt says that, not that it is unreachable", async ({
    app,
    me,
    newProject,
    screen,
    services: { hush },
  }) => {
    const project = await newProject({ dev: { API_KEY: "1" } });
    await hush.setFlaky("locked");
    await app.open(`${hush.flakyWebUrl}/${me.org}/${project.slug}/dev`);
    await expect(screen.getByText("API can't decrypt")).toBeVisible();
    await expect(screen.getByText("API unreachable")).toHaveCount(0);
  });

  test("sign-in with the API away says so instead of blaming the password", async ({
    app,
    browser,
    me,
    screen,
    services: { hush },
  }) => {
    await browser.clearCookies();
    await app.open(`${hush.flakyWebUrl}/login`);
    await hush.setFlaky("down");
    await screen.getByLabel("Email").fill(me.email);
    await screen.getByLabel("Password").fill(me.password);
    await screen.getByRole("button", "Sign in").tap();
    await expect(screen.getByRole("alert").filter({ hasText: /API/ }).first()).toBeVisible();
    await expect(screen.getByText("Email or password is incorrect.")).toHaveCount(0);
  });
});
