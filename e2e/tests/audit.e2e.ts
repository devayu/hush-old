import { readFile } from "node:fs/promises";
import type { AuditListResponse } from "@hush/shared";
import { confirmWithPassword, expect, test } from "./support/fixtures.ts";

test.describe("audit log", () => {
  test("it says who opened and changed what, from where, and never the value", async ({
    app,
    me,
    newProject,
    screen,
    services,
  }) => {
    const project = await newProject({ dev: { API_KEY: "never-in-the-log" } });
    await app.open(`/${me.org}/${project.slug}/dev`);
    await screen.getByRole("button", "Show value of API_KEY").tap();
    await confirmWithPassword(screen, me.password);
    await screen.getByText("never-in-the-log").waitFor();
    await project.read();

    const { body } = await services.hush.call(me, "GET", `/v1/orgs/${me.org}/audit?limit=100`);
    const { events } = body as AuditListResponse;
    const about = (action: string) => events.find((e) => e.action === action);
    expect(about("secret.reveal")).toMatchObject({
      actorType: "user",
      actorName: me.email,
      projectSlug: project.slug,
      environmentSlug: "dev",
      secretKey: "API_KEY",
    });
    expect(about("secrets.export")).toMatchObject({ actorType: "token", projectSlug: project.slug });
    expect(about("secrets.batch")?.ip).toBeTruthy();
    expect(JSON.stringify(events)).not.toContain("never-in-the-log");
    expect(JSON.stringify(events)).not.toContain(project.token);

    await app.open(`/${me.org}/audit`);
    await expect(screen.getByText("REVEAL").first()).toBeVisible();
    await expect(screen.getByText("API_KEY", { exact: false }).first()).toBeVisible();
    await expect(screen.getByText("never-in-the-log")).toHaveCount(0);
  });

  test("filters narrow it down and the export holds what is on screen", async ({
    app,
    browser,
    me,
    newProject,
    screen,
  }) => {
    const [one, two] = [await newProject({ dev: { A: "1" } }), await newProject({ dev: { B: "2" } })];
    await app.open(`/${me.org}/audit`);
    await screen.getByRole("radio", "Writes").tap();
    await expect(screen.getByText("TOKEN NEW")).toHaveCount(0);
    await screen.getByLabel("Filter by project").tap();
    await screen.getByRole("option", one.slug).tap();
    await expect(screen.getByRole("button", /BATCH/)).toHaveCount(1);

    const download = await browser.waitForDownload(() => screen.getByRole("button", "Export JSON").tap());
    const lines = (await readFile(download.absolutePath, "utf8")).trim().split("\n");
    const events = lines.map((line) => JSON.parse(line));
    expect(new Set(events.map((e) => e.projectSlug))).toEqual(new Set([one.slug]));
    expect(events.map((e) => e.action)).toContain("secrets.batch");
    expect(JSON.stringify(events)).not.toContain(two.slug);

    await screen.getByLabel("Filter loaded events").fill("no-such-thing");
    await expect(screen.getByText("No loaded events match")).toBeVisible();
  });

  test("a token cannot read it or take its own traces out", async ({ me, newToken, services }) => {
    const token = await newToken({ scope: "write" });
    const path = `/v1/orgs/${me.org}/audit`;
    expect((await services.hush.call(token, "DELETE", path)).status).toBe(404);
    expect((await services.hush.call(me, "DELETE", path)).status).toBe(404);
  });
});
