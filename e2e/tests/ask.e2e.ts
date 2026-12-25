import { choose, expect, test } from "./support/fixtures.ts";

test.describe("asking someone for a key", () => {
  test("someone without an account sends keys through a link, which works once", async ({
    app,
    browser,
    copied,
    me,
    newProject,
    screen,
  }) => {
    const project = await newProject({ dev: { OWN: "1" } });
    const env = `/${me.org}/${project.slug}/dev`;
    await app.open(env);
    await choose(screen, "More actions for dev", "Ask someone for a key");
    const names = screen.getByLabel("Key names, one per line");
    await names.fill("OWN");
    await screen.getByRole("button", "Make a link").tap();
    await expect(screen.getByText("OWN already has a value in dev. A link can only add keys.")).toBeVisible();
    await names.fill("STRIPE_KEY\nSTRIPE_WEBHOOK=\n");
    await screen.getByRole("button", "Make a link").tap();
    await expect(screen.getByText("Send them this link")).toBeVisible();
    await screen.getByRole("button", "Copy link").tap();
    await expect.poll(copied).toContain("/send#");
    const link = new URL((await copied()) ?? "");
    await screen.getByRole("button", "Done").tap();
    await expect(screen.getByText(/Link not opened yet/)).toBeVisible();

    await browser.clearCookies();
    await app.open(link.pathname + link.hash);
    await expect(screen.getByRole("heading", "You have 2 keys to send")).toBeVisible();
    await expect(screen.getByText(project.slug, { exact: true })).toBeVisible();
    await screen.getByRole("button", "Send", { exact: true }).tap();
    await expect(screen.getByText("Paste at least one key first.")).toBeVisible();
    await screen.getByLabel("STRIPE_KEY").fill("sk_live_1");
    await screen.getByRole("button", "Send 1 key").tap();
    await expect(screen.getByText("Key sent")).toBeVisible();
    expect(await project.read()).toEqual({ OWN: "1", STRIPE_KEY: "sk_live_1" });

    await browser.reload();
    await expect(screen.getByText("This link doesn't work any more")).toBeVisible();

    await browser.setCookies(
      me.cookies.map((c) => ({ ...c, domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" as const })),
    );
    await app.open(env);
    await expect(screen.getByRole("button", "Show value of STRIPE_KEY")).toBeVisible();
    await expect(screen.getByText(/Waiting for/)).toHaveCount(0);
  });

  test("a cancelled, reported or cut-off link sends nothing", async ({
    app,
    browser,
    me,
    newProject,
    screen,
    services: { hush },
  }) => {
    const project = await newProject();
    const requests = `/v1/orgs/${me.org}/projects/${project.slug}/envs/dev/key-requests`;
    const ask = async (key: string) => {
      const { status, body } = await hush.call(me, "POST", requests, { keys: [key] });
      expect(status).toBe(201);
      return new URL((body as { url: string }).url).hash;
    };
    const [cancelled, reported] = [await ask("FIRST_KEY"), await ask("SECOND_KEY")];

    await app.open(`/${me.org}/${project.slug}/dev`);
    await screen.getByRole("button", "Cancel the link for FIRST_KEY").tap();
    await expect(screen.getByText("Cancelled the link for FIRST_KEY.")).toBeVisible();
    await expect(screen.getByRole("button", "Cancel the link for FIRST_KEY")).toHaveCount(0);
    await expect(screen.getByRole("button", "Cancel the link for SECOND_KEY")).toBeVisible();

    await browser.clearCookies();
    await app.open(`/send${cancelled}`);
    await expect(screen.getByText("This link doesn't work any more")).toBeVisible();
    await app.open("/send");
    await expect(screen.getByText("Part of this link is missing")).toBeVisible();

    await app.open(`/send${reported}`);
    await screen.getByRole("button", "Report this link").tap();
    await screen.getByRole("button", "Report it").tap();
    await expect(screen.getByText("Link reported")).toBeVisible();
    await browser.reload();
    await expect(screen.getByText("This link doesn't work any more")).toBeVisible();
    expect(await project.read()).toEqual({});
  });
});
