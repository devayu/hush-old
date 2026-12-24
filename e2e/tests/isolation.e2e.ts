import { expect, signInBrowser, test } from "./support/fixtures.ts";

test.describe("two accounts on one hush", () => {
  test("one cannot open, list or change anything of the other", async ({
    app,
    browser,
    me,
    newProject,
    newToken,
    screen,
    services,
  }) => {
    const project = await newProject({ dev: { API_KEY: "for-me-only" } });
    const thief = await services.hush.createUser("thief");
    const theirs = await newProject({}, thief);
    const theirToken = await newToken({}, thief);
    const org = `/v1/orgs/${me.org}`;
    const env = `${org}/projects/${project.slug}/envs/dev`;

    const calls: [string, string, object?][] = [
      ["GET", `${org}/projects`],
      ["GET", `${org}/tokens`],
      ["GET", `${org}/audit`],
      ["GET", `${org}/projects/${project.slug}/matrix`],
      ["GET", `${env}/secrets`],
      ["GET", `${env}/secrets/API_KEY`],
      ["GET", `${env}/export`],
      ["PUT", `${env}/secrets/API_KEY`, { value: "stolen" }],
      ["POST", `${env}/secrets/batch`, { upsert: { API_KEY: "stolen" } }],
      ["DELETE", `${env}/secrets/API_KEY`],
      ["POST", `${org}/projects`, { slug: "planted", name: "planted" }],
      ["DELETE", `${org}/projects/${project.slug}`],
      ["POST", `${org}/tokens`, { name: "planted", scope: "write", expiresInDays: 1, password: thief.password }],
      // Their own address with my project in it.
      ["GET", `/v1/orgs/${thief.org}/projects/${project.slug}/envs/dev/export`],
      [
        "POST",
        `/v1/orgs/${thief.org}/projects/${theirs.slug}/envs/dev/secrets/copy`,
        { fromProject: project.slug, fromEnv: "dev", from: { project: project.slug, env: "dev" } },
      ],
    ];
    for (const who of [thief, theirToken]) {
      for (const [method, path, body] of calls) {
        const answer = await services.hush.call(who, method, path, body);
        expect({ method, path, refused: answer.status >= 400 && answer.status < 500 }).toEqual({
          method,
          path,
          refused: true,
        });
        expect(JSON.stringify(answer.body)).not.toContain("for-me-only");
      }
    }
    expect(await project.read()).toEqual({ API_KEY: "for-me-only" });

    await browser.clearCookies();
    await signInBrowser(browser, thief);
    for (const path of ["", "/tokens", "/audit", `/${project.slug}`, `/${project.slug}/dev`]) {
      await app.open(`/${me.org}${path}`);
      await expect(screen.getByRole("button", /^Account menu: thief/)).toBeVisible();
      await expect(screen.getByText(project.slug)).toHaveCount(0);
      await expect(screen.getByText("API_KEY")).toHaveCount(0);
    }
  });

  test("without signing in there is only the sign-in page", async ({ app, browser, me, newProject, screen }) => {
    const project = await newProject({ dev: { API_KEY: "1" } });
    await browser.clearCookies();
    for (const path of ["", "/tokens", "/audit", `/${project.slug}/dev`]) {
      await app.open(`/${me.org}${path}`);
      await browser.waitForURL(/\/login\?next=/);
      await expect(screen.getByRole("button", "Sign in")).toBeVisible();
    }
  });

  test("a stolen session without the dashboard's own secret is no use from elsewhere", async ({
    me,
    newProject,
    services,
  }) => {
    const project = await newProject({ dev: { API_KEY: "1" } });
    const path = `/v1/orgs/${me.org}/projects/${project.slug}/envs/dev/secrets`;
    expect((await services.hush.call(me, "GET", path)).status).toBe(200);
    const res = await fetch(services.hush.apiUrl + path, {
      headers: { cookie: me.cookies.map((c) => `${c.name}=${c.value}`).join("; ") },
    });
    expect(res.status).toBe(401);
  });
});
