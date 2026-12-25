import type { Screen } from "e2e";
import { choose, expect, test, type User, unique } from "./support/fixtures.ts";
import { playwright } from "./support/playwright.ts";

type Hush = { vercel: (path: string, body?: object) => Promise<unknown> };
type VercelProject = {
  id: string;
  name: string;
  env: { key: string; value?: string; target: string | string[] }[];
  live?: { built?: Record<string, string> };
};

const make = async (hush: Hush, body: object) => ((await hush.vercel("vercel/project", body)) as { id: string }).id;
const look = async (hush: Hush, id: string) =>
  ((await hush.vercel("vercel/projects")) as VercelProject[]).find((p) => p.id === id);
/** What Vercel holds for production, by key. */
const production = async (hush: Hush, id: string) =>
  Object.fromEntries(
    ((await look(hush, id))?.env ?? [])
      .filter((e) => [e.target].flat().includes("production"))
      .map((e) => [e.key, e.value]),
  );

async function connect(app: { open: (path: string) => Promise<void> }, screen: Screen, me: User) {
  await app.open(`/${me.org}/vercel`);
  await screen.getByRole("button", "Connect Vercel").tap();
  await screen.getByLabel("Your password").fill(me.password);
  await screen.getByRole("button", "Continue to Vercel").tap();
  await screen.getByRole("heading", /^Linked/).waitFor();
}

test.describe("Vercel", () => {
  test("connect, link a project, and a change in hush reaches the site after a redeploy", async ({
    app,
    me,
    newProject,
    screen,
    services: { hush },
  }) => {
    const project = await newProject({ dev: { DEV_ONLY: "d" }, prod: { API_KEY: "one" } });
    const id = await make(hush, { name: project.slug, deployed: true });
    await connect(app, screen, me);

    await screen.getByRole("button", `Link ${project.slug} to ${project.slug}`).tap();
    await screen.getByRole("button", "Review changes").tap();
    await expect(screen.getByText("Added: API_KEY", { exact: false })).toBeVisible();
    // Looking at the plan sends nothing.
    expect(await production(hush, id)).toEqual({});
    await screen.getByRole("button", "Link and send").tap();
    await expect(screen.getByText(`Linked ${project.slug} to ${project.slug}.`)).toBeVisible();
    await expect.poll(() => production(hush, id)).toEqual({ API_KEY: "one" });

    await project.write({ API_KEY: "two" }, "prod");
    await expect.poll(() => production(hush, id)).toEqual({ API_KEY: "two" });

    await app.open(`/${me.org}/vercel`);
    await screen.getByRole("button", `Redeploy ${project.slug}`).tap();
    await screen.getByText("Vercel is deploying…").waitFor();
    await hush.vercel("vercel/finish", { id });
    await expect(screen.getByText(`${project.slug} is live with the latest values.`)).toBeVisible({ timeout: 20_000 });
    expect((await look(hush, id))?.live?.built).toMatchObject({ API_KEY: "two" });
  });

  test("a key Vercel already has is left alone and named", async ({
    app,
    me,
    newProject,
    screen,
    services: { hush },
  }) => {
    const project = await newProject({ prod: { THEIRS: "from-hush", OURS: "1" } });
    const id = await make(hush, { name: project.slug, env: [{ key: "THEIRS", value: "set-by-hand" }] });
    await connect(app, screen, me);
    await screen.getByRole("button", `Link ${project.slug} to ${project.slug}`).tap();
    await screen.getByRole("button", "Review changes").tap();
    await screen.getByRole("button", "Link and send").tap();

    await screen.getByRole("button", "1 key not sent").tap();
    await expect(screen.getByText("THEIRS")).toBeVisible();
    expect(await production(hush, id)).toEqual({ THEIRS: "set-by-hand", OURS: "1" });
  });

  test("deleting a secret takes it out of Vercel; unlinking leaves the site working", async ({
    app,
    me,
    newProject,
    screen,
    services: { hush },
  }) => {
    const project = await newProject({ prod: { KEPT: "1", GONE: "2" } });
    const id = await make(hush, { name: project.slug });
    await connect(app, screen, me);
    await screen.getByRole("button", `Link ${project.slug} to ${project.slug}`).tap();
    await screen.getByRole("button", "Review changes").tap();
    await screen.getByRole("button", "Link and send").tap();
    await expect.poll(() => production(hush, id)).toEqual({ KEPT: "1", GONE: "2" });

    const path = `/v1/orgs/${me.org}/projects/${project.slug}/envs/prod/secrets/GONE`;
    await hush.call(project.token, "DELETE", path);
    await expect.poll(() => production(hush, id)).toEqual({ KEPT: "1" });

    await choose(screen, `More actions for ${project.slug}`, "Unlink");
    await screen.getByRole("alertdialog").getByRole("button", "Unlink").tap();
    await expect(screen.getByText(`Unlinked ${project.slug}.`)).toBeVisible();
    await project.write({ KEPT: "changed" }, "prod");
    // Another linked project shows that the sender has been past.
    const other = await newProject({ prod: { MARK: "1" } });
    const otherId = await make(hush, { name: other.slug });
    await app.open(`/${me.org}/vercel`);
    await screen.getByRole("button", `Link ${other.slug} to ${other.slug}`).tap();
    await screen.getByRole("button", "Review changes").tap();
    await screen.getByRole("button", "Link and send").tap();
    await expect.poll(() => production(hush, otherId)).toEqual({ MARK: "1" });
    expect(await production(hush, id)).toEqual({ KEPT: "1" });
  });

  test("a Vercel project becomes a hush project, linked and ready for its secrets", async ({
    app,
    me,
    screen,
    services: { hush },
  }) => {
    const name = unique("site");
    const id = await make(hush, { name });
    await connect(app, screen, me);
    await screen.getByRole("button", `Add ${name} to hush`).tap();
    await expect(screen.getByRole("link", name)).toBeVisible();
    const path = `/v1/orgs/${me.org}/projects/${name}/envs/prod/secrets/batch`;
    const { body } = await hush.call(me, "POST", `/v1/orgs/${me.org}/tokens`, {
      name: "e2e",
      scope: "write",
      password: me.password,
    });
    await hush.call((body as { token: string }).token, "POST", path, { upsert: { API_KEY: "1" } });
    await expect.poll(() => production(hush, id)).toEqual({ API_KEY: "1" });
  });

  test("the list from Vercel has its place while it loads, and is there at once on the way back", async ({
    app,
    me,
    screen,
    services: { hush },
  }) => {
    const name = unique("site");
    await make(hush, { name });
    await connect(app, screen, me);
    const row = screen.getByRole("button", `Add ${name} to hush`);
    await expect(row).toBeVisible();

    const { page } = playwright();
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route(`**/${me.org}/vercel`, async (route) => {
      if (route.request().method() === "POST") await held;
      await route.continue();
    });
    // Another page of hush and back: the list is there although Vercel has not answered.
    const menu = screen.getByRole("navigation", "Main");
    await menu.getByRole("link", "Tokens").tap();
    await screen.getByRole("heading", "API tokens").waitFor();
    await menu.getByRole("link", "Vercel").tap();
    await expect(row).toBeVisible();
    // A new load has nothing to show yet. The rows that hold the place are as high as real ones.
    await page.reload();
    const loading = page.getByText("Loading projects from Vercel");
    await loading.waitFor({ state: "attached" });
    const place = await loading.locator("xpath=..").evaluate((el) => (el.children[1] as HTMLElement).offsetHeight);
    answer();
    await expect(row).toBeVisible();
    const real = await page.locator("li", { hasText: name }).evaluate((el) => (el as HTMLElement).offsetHeight);
    expect(place).toBe(real);
    await page.unroute(`**/${me.org}/vercel`);
  });

  test("when the list from Vercel can't be read, the page says so and tries again", async ({
    app,
    me,
    screen,
    services: { hush },
  }) => {
    const name = unique("site");
    await make(hush, { name });
    await connect(app, screen, me);
    await screen.getByRole("button", `Add ${name} to hush`).waitFor();
    await hush.vercel("vercel/state", { down: 503 });
    try {
      await app.open(`/${me.org}/vercel`);
      await expect(screen.getByText("Couldn't list your Vercel projects.", { exact: false })).toBeVisible();
    } finally {
      await hush.vercel("vercel/state", { down: 0 });
    }
    await screen.getByRole("button", "Try again").tap();
    await expect(screen.getByRole("button", `Add ${name} to hush`)).toBeVisible();
  });

  test("while Vercel is down nothing is lost, and it is sent when Vercel is back", async ({
    app,
    me,
    newProject,
    screen,
    services: { hush },
  }) => {
    const project = await newProject({ prod: { API_KEY: "one" } });
    const id = await make(hush, { name: project.slug });
    await connect(app, screen, me);
    await screen.getByRole("button", `Link ${project.slug} to ${project.slug}`).tap();
    await screen.getByRole("button", "Review changes").tap();
    await screen.getByRole("button", "Link and send").tap();
    await expect.poll(() => production(hush, id)).toEqual({ API_KEY: "one" });

    await hush.vercel("vercel/state", { down: 503 });
    try {
      await project.write({ API_KEY: "two" }, "prod");
      expect(await project.read("prod")).toEqual({ API_KEY: "two" });
    } finally {
      await hush.vercel("vercel/state", { down: 0 });
    }
    await app.open(`/${me.org}/vercel`);
    await choose(screen, "More actions for Vercel", "Send everything again");
    await expect.poll(() => production(hush, id), { timeout: 20_000 }).toEqual({ API_KEY: "two" });
  });

  test("when Vercel throws hush out, the page says so and offers to connect again", async ({
    app,
    browser,
    me,
    newProject,
    screen,
    services: { hush },
  }) => {
    await newProject();
    await connect(app, screen, me);

    const installation = (await hush.vercel("vercel/installation")) as string;
    // Vercel tells hush. Anyone else who says so is not believed.
    const send = async (secret?: string) => {
      const event = (await hush.vercel("vercel/event", {
        type: "integration-configuration.removed",
        payload: { configuration: { id: installation } },
        secret,
      })) as { headers: Record<string, string>; body: string };
      return (await fetch(`${hush.apiUrl}/vercel/webhook`, { method: "POST", ...event })).status;
    };
    expect(await send("a-guess")).toBe(401);
    await browser.reload();
    await expect(screen.getByText("hush stopped sending to Vercel", { exact: false })).toHaveCount(0);
    expect(await send()).toBe(204);
    await browser.reload();
    await expect(screen.getByText("hush stopped sending to Vercel", { exact: false })).toBeVisible();
    await screen.getByRole("button", "Connect again").tap();
    await screen.getByLabel("Your password").fill(me.password);
    await screen.getByRole("button", "Continue to Vercel").tap();
    await screen.getByRole("heading", /^Linked/).waitFor();
    await expect(screen.getByText("hush stopped sending to Vercel", { exact: false })).toHaveCount(0);
  });

  test("a link to finish connecting that hush did not start is refused", async ({ app, me, screen }) => {
    await app.open(`/vercel/callback?code=stolen&configurationId=icfg_1&state=made-up`);
    await expect(screen.getByRole("heading", "Vercel isn't connected")).toBeVisible();
    await app.open(`/${me.org}/vercel`);
    await expect(screen.getByRole("button", "Connect Vercel")).toBeVisible();
  });
});
