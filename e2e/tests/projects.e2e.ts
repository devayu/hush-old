import { choose, expect, test, unique } from "./support/fixtures.ts";
import { playwright } from "./support/playwright.ts";

test.describe("projects and environments", () => {
  test("a new project starts with three environments and takes its address from its name", async ({
    app,
    browser,
    me,
    newProject,
    screen,
  }) => {
    await newProject();
    await app.open(`/${me.org}`);
    await screen.getByRole("button", "New project").tap();
    await screen.getByLabel("Name").fill("Billing API (v2)");
    await expect(screen.getByLabel("Slug")).toHaveValue("billing-api-v2");
    await screen.getByRole("button", "Create project").tap();

    await expect(screen.getByText("Created billing-api-v2 with dev, staging and prod.")).toBeVisible();
    await browser.waitForURL(`**/${me.org}/billing-api-v2`);
    for (const env of ["dev", "staging", "prod"]) {
      await expect(screen.getByRole("navigation", "Environments").getByRole("link", env)).toBeVisible();
    }
  });

  test("an address that is taken, reserved or impossible is refused, with the reason", async ({
    app,
    me,
    newProject,
    screen,
  }) => {
    const { slug } = await newProject();
    await app.open(`/${me.org}`);
    await screen.getByRole("button", "New project").tap();
    await screen.getByLabel("Name").fill("Mine");
    for (const [address, reason] of [
      [slug, `A project with the slug ${slug} already exists.`],
      ["tokens", "hush uses this name for one of its own pages. Choose another."],
      ["Has Spaces", "Use a-z, 0-9 and hyphens, starting with a letter or digit."],
    ] as const) {
      await screen.getByLabel("Slug").fill(address);
      await screen.getByRole("button", "Create project").tap();
      await expect(screen.getByLabel("Slug")).toHaveAttribute("aria-invalid", "true");
      await expect(screen.getByText(reason, { exact: false }).first()).toBeVisible();
    }
  });

  test("the list can be searched and shows which projects miss values", async ({ app, me, newProject, screen }) => {
    const whole = await newProject();
    const holes = await newProject({ dev: { ONLY_IN_DEV: "1" } });
    await app.open(`/${me.org}`);
    const link = (slug: string) => screen.getByRole("link", new RegExp(slug));
    await screen.getByRole("radio", /^Missing values/).tap();
    await expect(link(holes.slug)).toBeVisible();
    await expect(link(whole.slug)).toHaveCount(0);

    // Typing right after this once lost letters, or all of them.
    await screen.getByRole("radio", /^All projects/).tap();
    const search = playwright().page.getByRole("searchbox", { name: "Search projects" });
    await search.focus();
    await playwright().page.keyboard.type(whole.slug, { delay: 15 });
    expect(await search.inputValue()).toBe(whole.slug);
    await expect(link(whole.slug)).toBeVisible();
    await expect(link(holes.slug)).toHaveCount(0);
    await screen.getByLabel("Search projects").fill("no-such-thing");
    await expect(screen.getByText("No projects match “no-such-thing”.")).toBeVisible();
  });

  test("an environment is added, and deleted only after typing its name", async ({
    app,
    browser,
    me,
    newProject,
    screen,
  }) => {
    const project = await newProject({ dev: { API_KEY: "kept" } });
    await app.open(`/${me.org}/${project.slug}`);
    await screen.getByRole("button", "Environment", { exact: false }).tap();
    const dialog = screen.getByRole("dialog");
    await dialog.getByLabel("Name").fill("dev");
    await dialog.getByRole("button", "Create environment").tap();
    await expect(dialog.getByText(`An environment with the slug dev already exists in ${project.slug}.`)).toBeVisible();
    await dialog.getByLabel("Name").fill("Preview");
    await dialog.getByRole("button", "Create environment").tap();
    await browser.waitForURL(`**/${project.slug}/preview`);
    await project.write({ API_KEY: "soon-gone" }, "preview");
    await browser.reload();

    await choose(screen, "More actions for preview", "Delete environment");
    const alert = screen.getByRole("alertdialog");
    await alert.getByLabel("Type preview to confirm").fill("previe");
    await expect(alert.getByRole("button", "Delete preview")).toBeDisabled();
    await alert.getByLabel("Type preview to confirm").fill("preview");
    await alert.getByRole("button", "Delete preview").tap();
    await expect(screen.getByText(`Deleted preview from ${project.slug}.`)).toBeVisible();
    await expect(screen.getByRole("navigation", "Environments").getByRole("link", "preview")).toHaveCount(0);
    expect(await project.read("dev")).toEqual({ API_KEY: "kept" });
  });

  test("the overview shows where a key is missing and fills the hole there", async ({
    app,
    me,
    newProject,
    screen,
  }) => {
    const project = await newProject({ dev: { API_KEY: "d", SHARED: "1" }, prod: { SHARED: "2" } });
    await app.open(`/${me.org}/${project.slug}`);
    const grid = screen.getByRole("grid");
    await expect(grid.getByRole("gridcell", /^API_KEY in dev: set, version 1/)).toBeVisible();
    await grid.getByRole("gridcell", "API_KEY in prod: missing").tap();
    await screen.getByRole("dialog").getByLabel("Value").fill("p");
    await screen.getByRole("button", "Add to prod").tap();

    await expect(grid.getByRole("gridcell", /^API_KEY in prod: set/)).toBeVisible();
    expect(await project.read("prod")).toEqual({ API_KEY: "p", SHARED: "2" });
  });

  test("a project or environment that does not exist says so and leads back", async ({
    app,
    me,
    newProject,
    screen,
  }) => {
    const project = await newProject();
    await app.open(`/${me.org}/${unique("nothing")}`);
    await expect(screen.getByRole("heading", "Project not found")).toBeVisible();
    await app.open(`/${me.org}/${project.slug}/nothing`);
    await expect(screen.getByRole("heading", "Environment not found")).toBeVisible();
    await screen.getByRole("link", `Back to ${project.slug}`).tap();
    await expect(screen.getByRole("navigation", "Environments")).toBeVisible();
  });
});
