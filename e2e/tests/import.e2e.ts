import { expect, test } from "./support/fixtures.ts";

const FILE = `# from the old laptop
export DATABASE_URL="postgres://db"
KEPT=from-the-file
EMPTY=
QUOTED='a # b'
MULTI="one
two"
HUSH_TOKEN=reserved
1BAD=x
not a line`;

test.describe("importing a .env file", () => {
  test("the preview says what happens to every line, and only that happens", async ({
    app,
    me,
    newProject,
    screen,
  }) => {
    const project = await newProject({ dev: { KEPT: "already-here" } });
    await app.open(`/${me.org}/${project.slug}/dev`);
    await screen.getByRole("button", "Import .env").tap();
    const sheet = screen.getByRole("dialog");
    await sheet.getByRole("textbox").fill(FILE);

    const preview = sheet.getByRole("table");
    await expect(preview.getByRole("row", /DATABASE_URL.*New/)).toBeVisible();
    await expect(preview.getByRole("row", /KEPT.*Skipped, exists/)).toBeVisible();
    await expect(preview.getByRole("row", /HUSH_TOKEN.*Invalid key/)).toBeVisible();
    // The preview is on screen for longer than a value should be.
    await expect(preview.getByText("postgres://db")).toHaveCount(0);

    await sheet.getByRole("button", "Import 4 secrets to dev").tap();
    await expect(screen.getByText(/^Imported to dev: 4 created, 0 updated, 1 skipped\.$/)).toBeVisible();
    expect(await project.read()).toEqual({
      KEPT: "already-here",
      DATABASE_URL: "postgres://db",
      EMPTY: "",
      QUOTED: "a # b",
      MULTI: "one\ntwo",
    });
  });

  test("existing keys change only after asking for it", async ({ app, me, newProject, screen }) => {
    const project = await newProject({ dev: { KEPT: "old" } });
    await app.open(`/${me.org}/${project.slug}/dev`);
    await screen.getByRole("button", "Import .env").tap();
    const sheet = screen.getByRole("dialog");
    await sheet.getByRole("textbox").fill("KEPT=new");
    await expect(sheet.getByRole("button", "Import 0 secrets to dev")).toBeDisabled();
    await sheet.getByLabel("Overwrite existing keys").tap();
    await expect(sheet.getByRole("row", /KEPT.*Overwrites v1/)).toBeVisible();
    await sheet.getByRole("button", "Import 1 secret to dev").tap();
    await sheet.waitFor({ state: "hidden" });
    expect(await project.read()).toEqual({ KEPT: "new" });
  });

  test("a file with nothing in it cannot be imported", async ({ app, me, newProject, screen }) => {
    const project = await newProject({ dev: { KEPT: "1" } });
    await app.open(`/${me.org}/${project.slug}/dev`);
    await screen.getByRole("button", "Import .env").tap();
    const sheet = screen.getByRole("dialog");
    await sheet.getByRole("textbox").fill("# only a comment\n\n");
    await expect(sheet.getByText("No KEY=value lines found.")).toBeVisible();
    await expect(sheet.getByRole("button", "Import 0 secrets to dev")).toBeDisabled();
  });
});
