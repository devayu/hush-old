import type { TokenMeta } from "@hush/shared";
import type { Screen } from "e2e";
import { expect, mailTo, pick, test, type User, unique } from "./support/fixtures.ts";

async function openForm(screen: Screen, name: string) {
  await screen.getByRole("button", "Create token").first().tap();
  await screen.getByLabel("Name").fill(name);
}

async function submit(screen: Screen, me: User) {
  await screen.getByLabel("Your password").fill(me.password);
  await screen.getByRole("region", "Create token").getByRole("button", "Create token").tap();
}

test.describe("API tokens", () => {
  test("a new one is shown once, works, and stops working when it is revoked", async ({
    app,
    browser,
    copied,
    me,
    newProject,
    screen,
    services,
  }) => {
    const { slug } = await newProject({ dev: { API_KEY: "1" }, prod: { API_KEY: "2" } });
    const name = unique("ci");
    await app.open(`/${me.org}/tokens`);
    await openForm(screen, name);
    await pick(screen, "Project", slug);
    await pick(screen, "Environment", "dev");
    await submit(screen, me);

    const shown = screen.getByRole("region", "New API token");
    await shown.getByRole("button", "Copy token").tap();
    await expect.poll(copied).toMatch(/^hush_/);
    const token = (await copied()) ?? "";
    await shown.getByRole("button", "Close token").tap();
    await browser.reload();
    await expect(screen.getByRole("button", `Revoke ${name}`)).toBeVisible();
    await expect(screen.getByText(token)).toHaveCount(0);
    await mailTo(services, me.email, "API token created");

    const read = (env: string) =>
      services.hush.call(token, "GET", `/v1/orgs/${me.org}/projects/${slug}/envs/${env}/export`);
    expect(await read("dev")).toEqual({ status: 200, body: { API_KEY: "1" } });

    await screen.getByRole("button", `Revoke ${name}`).tap();
    await screen.getByRole("alertdialog", `Revoke ${name}?`).getByRole("button", "Revoke token").tap();
    await expect(screen.getByText(`Revoked ${name}.`)).toBeVisible();
    expect((await read("dev")).status).toBe(401);
  });

  test("it can only do what it was made for", async ({ me, newProject, newToken, services }) => {
    const mine = await newProject({ dev: { API_KEY: "1" }, prod: { API_KEY: "2" } });
    const other = await newProject({ dev: { API_KEY: "3" } });
    const at = (slug: string, env: string) => `/v1/orgs/${me.org}/projects/${slug}/envs/${env}`;
    const status = async (...call: Parameters<typeof services.hush.call>) => (await services.hush.call(...call)).status;

    const reader = await newToken({ scope: "read", project: mine.slug, env: "dev" });
    expect(await status(reader, "GET", `${at(mine.slug, "dev")}/export`)).toBe(200);
    // The same answer as for something that does not exist, so it learns nothing about the rest.
    expect(await status(reader, "GET", `${at(mine.slug, "prod")}/export`)).toBe(
      await status(reader, "GET", `${at(mine.slug, "nothing")}/export`),
    );
    for (const place of [at(mine.slug, "prod"), at(other.slug, "dev")]) {
      expect([403, 404]).toContain(await status(reader, "GET", `${place}/export`));
      expect([403, 404]).toContain(await status(reader, "PUT", `${place}/secrets/API_KEY`, { value: "x" }));
    }
    expect(await status(reader, "PUT", `${at(mine.slug, "dev")}/secrets/API_KEY`, { value: "x" })).toBe(403);
    expect(await status(reader, "DELETE", `${at(mine.slug, "dev")}/secrets/API_KEY`)).toBe(403);
    expect(await mine.read()).toEqual({ API_KEY: "1" });

    // A token that may write one project must not be able to make itself a bigger one.
    const writer = await newToken({ scope: "write", project: mine.slug });
    expect(
      await status(writer, "POST", `/v1/orgs/${me.org}/tokens`, { name: "more", scope: "write", expiresInDays: 1 }),
    ).toBe(403);
    expect(await status(writer, "DELETE", `/v1/orgs/${me.org}/projects/${other.slug}`)).not.toBe(200);
    expect(await other.read()).toEqual({ API_KEY: "3" });
  });

  test("one hour means one hour", async ({ app, me, newProject, screen, services }) => {
    await newProject();
    const name = unique("job");
    await app.open(`/${me.org}/tokens`);
    await openForm(screen, name);
    await pick(screen, "Expires", "1 hour");
    await submit(screen, me);
    await screen.getByRole("region", "New API token").waitFor();

    const { tokens } = (await services.hush.call(me, "GET", `/v1/orgs/${me.org}/tokens`)).body as {
      tokens: TokenMeta[];
    };
    const made = tokens.find((t) => t.name === name);
    const minutes = (Date.parse(made?.expiresAt ?? "") - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(58);
    expect(minutes).toBeLessThanOrEqual(60);
  });

  test("the form refuses no name, half a day and a wrong password", async ({
    app,
    me,
    newProject,
    screen,
    services,
  }) => {
    await newProject();
    await app.open(`/${me.org}/tokens`);
    const count = async () =>
      ((await services.hush.call(me, "GET", `/v1/orgs/${me.org}/tokens`)).body as { tokens: TokenMeta[] }).tokens
        .length;
    const before = await count();
    await openForm(screen, " ");
    await pick(screen, "Expires", "Custom");
    await screen.getByLabel("Expires in days").fill("0.5");
    await submit(screen, me);
    await expect(screen.getByText("Name is required.")).toBeVisible();
    await expect(screen.getByText("Enter a whole number of days, 1 or more.")).toBeVisible();

    await screen.getByLabel("Name").fill("ci");
    await screen.getByLabel("Expires in days").fill("3");
    await submit(screen, { ...me, password: "not-the-password" });
    await expect(screen.getByText("Password is incorrect.")).toBeVisible();
    expect(await count()).toBe(before);
  });

  test("closing it without copying asks first", async ({ app, me, newProject, screen }) => {
    await newProject();
    await app.open(`/${me.org}/tokens`);
    await openForm(screen, "ci");
    await submit(screen, me);
    const shown = screen.getByRole("region", "New API token");
    await shown.getByRole("button", "Close token").tap();
    await screen.getByRole("button", "Go back").tap();
    await expect(shown).toBeVisible();
    await shown.getByRole("button", "Close token").tap();
    await screen.getByRole("button", "Close without copying").tap();
    await expect(shown).toHaveCount(0);
  });

  test("use from another network is mailed to the owner, until they turn that off", async ({
    app,
    me,
    newProject,
    newToken,
    screen,
    services,
  }) => {
    const { slug } = await newProject({ dev: { API_KEY: "1" } });
    const [loud, quiet] = [unique("laptop"), unique("ci")];
    const tokens = [
      await newToken({ name: loud, project: slug }),
      await newToken({ name: quiet, project: slug }),
    ] as const;
    await app.open(`/${me.org}/tokens`);
    await screen.getByRole("button", `Turn off alerts for ${quiet}`).tap();
    await confirmAlertsOff();
    await expect(screen.getByText(`Alerts off for ${quiet}.`)).toBeVisible();

    for (const ip of ["198.51.100.7", "203.0.113.9"]) {
      for (const token of tokens) {
        const path = `/v1/orgs/${me.org}/projects/${slug}/envs/dev/export`;
        expect((await services.hush.call(token, "GET", path, undefined, ip)).status).toBe(200);
      }
    }
    const mail = await mailTo(services, me.email, "API token used from a new network");
    expect(mail.body).toContain(loud);
    const all = (await services.hush.mail(me.email)).filter((m) => m.title === "API token used from a new network");
    expect(all).toHaveLength(1);

    async function confirmAlertsOff() {
      const dialog = screen.getByRole("dialog", `Turn off alerts for ${quiet}?`);
      await dialog.getByLabel("Your password").fill(me.password);
      await dialog.getByRole("button", "Turn off alerts").tap();
    }
  });

  test("a made-up token gets nothing", async ({ me, services }) => {
    const answer = await services.hush.call(`hush_${"a".repeat(43)}`, "GET", `/v1/orgs/${me.org}/projects`);
    expect(answer.status).toBe(401);
  });
});
