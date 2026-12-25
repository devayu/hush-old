import { choose, confirmWithPassword, expect, pick, test } from "./support/fixtures.ts";
import { recordTraffic } from "./support/playwright.ts";

const DB = "postgres://app:s3cr3t@db.internal/app";

test.describe("secrets", () => {
  test("one is added, opened, changed and deleted, and the app gets each value", async ({
    app,
    copied,
    me,
    newProject,
    screen,
  }) => {
    const project = await newProject({ dev: { FIRST: "1" } });
    await app.open(`/${me.org}/${project.slug}/dev`);

    await screen.getByRole("button", "Add secret").tap();
    await screen.getByLabel("Key").fill("DATABASE_URL");
    await screen.getByLabel("Value").fill(DB);
    await screen.getByRole("button", "Add to dev").tap();
    await expect(screen.getByText("Added DATABASE_URL to dev.").first()).toBeVisible();
    expect(await project.read()).toEqual({ FIRST: "1", DATABASE_URL: DB });

    await screen.getByRole("button", "Show value of DATABASE_URL").tap();
    await confirmWithPassword(screen, me.password);
    await expect(screen.getByText(DB)).toBeVisible();
    await screen.getByRole("button", "Copy value of DATABASE_URL").tap();
    await expect.poll(copied).toBe(DB);

    await choose(screen, "More actions for DATABASE_URL", "Edit value");
    await screen.getByLabel("New value").fill("postgres://new");
    await screen.getByRole("button", "Save to dev").tap();
    await expect(screen.getByText("Saved DATABASE_URL to dev as v2.")).toBeVisible();
    expect(await project.read()).toEqual({ FIRST: "1", DATABASE_URL: "postgres://new" });

    await choose(screen, "More actions for DATABASE_URL", "Delete");
    await screen.getByRole("button", "Delete from dev").tap();
    await expect(screen.getByText("Deleted DATABASE_URL from dev.")).toBeVisible();
    expect(await project.read()).toEqual({ FIRST: "1" });

    await screen.getByRole("button", "Undo").tap();
    await expect(screen.getByRole("button", "Show value of DATABASE_URL")).toBeVisible();
    expect(await project.read()).toEqual({ FIRST: "1", DATABASE_URL: "postgres://new" });
  });

  test("a new or changed key is marked where it landed, and a filter marks nothing", async ({
    app,
    browser,
    me,
    newProject,
    screen,
  }) => {
    const project = await newProject({ dev: { A_KEY: "1", Z_KEY: "2" } });
    const marked = () =>
      browser.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("tr[data-arrived]")].map((row) => row.dataset.secretKey ?? ""),
      );
    await app.open(`/${me.org}/${project.slug}/dev`);
    await screen.getByRole("button", "Show value of A_KEY").waitFor();
    expect(await marked()).toEqual([]);

    await screen.getByRole("button", "Add secret").tap();
    await screen.getByLabel("Key").fill("MIDDLE_KEY");
    await screen.getByLabel("Value").fill("3");
    await screen.getByRole("button", "Add to dev").tap();
    await expect.poll(marked).toEqual(["MIDDLE_KEY"]);
    await expect.poll(marked).toEqual([]);

    const filter = screen.getByLabel("Filter keys").first();
    await filter.fill("Z_");
    await expect(screen.getByRole("button", "Show value of A_KEY")).toHaveCount(0);
    await filter.fill("");
    await expect(screen.getByRole("button", "Show value of A_KEY")).toBeVisible();
    expect(await marked()).toEqual([]);

    await choose(screen, "More actions for A_KEY", "Edit value");
    await screen.getByLabel("New value").fill("changed");
    await screen.getByRole("button", "Save to dev").tap();
    await expect.poll(marked).toEqual(["A_KEY"]);
  });

  test("a value never crosses the web server in readable form, on the way in or out", async ({
    app,
    browser,
    me,
    newProject,
    screen,
  }) => {
    const [stored, typed, imported] = ["stored-Zq81", "typed-Xw72", "imported-Vb63"];
    const project = await newProject({ dev: { STORED: stored } });
    await app.open(`/${me.org}/${project.slug}/dev`);
    const traffic = recordTraffic();
    await browser.reload();

    await screen.getByRole("button", "Add secret").tap();
    await screen.getByLabel("Key").fill("TYPED");
    await screen.getByLabel("Value").fill(typed);
    await screen.getByRole("button", "Add to dev").tap();
    await screen.getByRole("button", "Show value of TYPED").waitFor();

    await screen.getByRole("button", "Import .env").tap();
    await screen.getByRole("dialog").getByRole("textbox").fill(`IMPORTED=${imported}`);
    await screen.getByRole("button", "Import 1 secret to dev").tap();
    await screen.getByRole("button", "Show value of IMPORTED").waitFor();

    await screen.getByRole("button", "Show value of STORED").tap();
    await confirmWithPassword(screen, me.password);
    await screen.getByText(stored).waitFor();
    expect(await project.read()).toEqual({ STORED: stored, TYPED: typed, IMPORTED: imported });

    const wire = await traffic();
    expect(wire).toContain("IMPORTED"); // The recording works.
    for (const value of [stored, typed, imported]) {
      expect(wire).not.toContain(value);
      expect(wire).not.toContain(Buffer.from(value).toString("base64").slice(0, 12));
    }
  });

  test("opening one asks who you are: a wrong password or a closed question shows nothing", async ({
    app,
    me,
    newProject,
    screen,
  }) => {
    const project = await newProject({ dev: { API_KEY: "for-the-owner", OTHER: "opens-without-asking" } });
    await app.open(`/${me.org}/${project.slug}/dev`);
    const dialog = screen.getByRole("dialog", "Confirm it's you");

    await screen.getByRole("button", "Show value of API_KEY").tap();
    await dialog.getByLabel("Your password").fill("not-the-password");
    await dialog.getByRole("button", "Confirm").tap();
    await expect(dialog.getByText("Password is incorrect.")).toBeVisible();
    await dialog.getByRole("button", "Cancel").tap();
    await dialog.waitFor({ state: "hidden" });
    await expect(screen.getByRole("button", "Show value of API_KEY")).toBeVisible();
    await expect(screen.getByText("for-the-owner")).toHaveCount(0);

    await screen.getByRole("button", "Copy value of API_KEY").tap();
    await confirmWithPassword(screen, me.password);
    // Copying does not put it on screen.
    await expect(screen.getByRole("button", "Copied API_KEY")).toBeVisible();
    await expect(screen.getByText("for-the-owner")).toHaveCount(0);

    await screen.getByRole("button", "Show value of OTHER").tap();
    await expect(screen.getByText("opens-without-asking")).toBeVisible();
  });

  test("an open value hides after 30 seconds, and at once with Escape", async ({
    app,
    browser,
    me,
    newProject,
    screen,
  }) => {
    const project = await newProject({ dev: { API_KEY: "not-for-long" } });
    await app.open(`/${me.org}/${project.slug}/dev`);
    const value = screen.getByText("not-for-long");
    await screen.getByRole("button", "Show value of API_KEY").tap();
    await confirmWithPassword(screen, me.password);
    await value.waitFor();
    await screen.getByRole("button", "Hide value of API_KEY").press("Escape");
    await expect(value).toHaveCount(0);

    await browser.clock.install();
    await app.open(`/${me.org}/${project.slug}/dev`);
    await screen.getByRole("button", "Show value of API_KEY").tap();
    await value.waitFor();
    await browser.clock.runFor(27_000);
    await expect(value).toBeVisible();
    await browser.clock.runFor(4_000);
    await expect(value).toHaveCount(0);
  });

  test("two people edit the same key: the second is told instead of overwriting the first", async ({
    app,
    me,
    newProject,
    screen,
  }) => {
    const project = await newProject({ dev: { API_KEY: "original" } });
    await app.open(`/${me.org}/${project.slug}/dev`);
    await choose(screen, "More actions for API_KEY", "Edit value");
    const dialog = screen.getByRole("dialog");
    await dialog.getByLabel("New value").fill("mine");
    await project.write({ API_KEY: "theirs" });
    await dialog.getByRole("button", "Save to dev").tap();

    await expect(
      dialog.getByText("API_KEY changed since you opened it (now v2). Reload to see the latest version."),
    ).toBeVisible();
    expect(await project.read()).toEqual({ API_KEY: "theirs" });

    await dialog.getByRole("button", "Reload").tap();
    await dialog.getByLabel("New value").fill("mine");
    await dialog.getByRole("button", "Save to dev (replaces v2)").tap();
    await expect(screen.getByText("Saved API_KEY to dev as v3.")).toBeVisible();
    expect(await project.read()).toEqual({ API_KEY: "mine" });
  });

  test("adding a key someone else just added does not overwrite theirs", async ({ app, me, newProject, screen }) => {
    const project = await newProject({ dev: { FIRST: "1" } });
    await app.open(`/${me.org}/${project.slug}/dev`);
    await screen.getByRole("button", "Add secret").tap();
    await screen.getByLabel("Key").fill("NEW_KEY");
    await screen.getByLabel("Value").fill("mine");
    await project.write({ NEW_KEY: "theirs" });
    await screen.getByRole("button", "Add to dev").tap();

    await expect(screen.getByRole("button", "Edit it instead")).toBeVisible();
    expect(await project.read()).toEqual({ FIRST: "1", NEW_KEY: "theirs" });
  });

  test("an old version comes back as a new one", async ({ app, me, newProject, screen }) => {
    const project = await newProject({ dev: { API_KEY: "good" } });
    await project.write({ API_KEY: "broken" });
    await app.open(`/${me.org}/${project.slug}/dev`);
    await choose(screen, "More actions for API_KEY", "Version history");
    await screen.getByRole("list", "Versions of API_KEY").getByRole("button", "Restore v1").tap();
    await screen.getByRole("alertdialog", "Restore v1 in dev?").getByRole("button", "Restore v1").tap();

    await expect(screen.getByText("Restored API_KEY to v1's value as v3.")).toBeVisible();
    expect(await project.read()).toEqual({ API_KEY: "good" });
  });

  test("a key or value an app could not use is refused before it is sent", async ({ app, me, newProject, screen }) => {
    const project = await newProject({ dev: { TAKEN: "1" } });
    await app.open(`/${me.org}/${project.slug}/dev`);
    await screen.getByRole("button", "Add secret").tap();
    const add = screen.getByRole("button", "Add to dev");
    for (const [key, reason] of [
      ["", "Enter a key name."],
      ["2FA_KEY", "Use A-Z, 0-9 and _ only, and don't start with a digit."],
      ["WITH-DASH", "Use A-Z, 0-9 and _ only, and don't start with a digit."],
      ["HUSH_TOKEN", "Keys starting with HUSH_ are reserved."],
      ["TAKEN", "TAKEN already exists in dev."],
      ["A".repeat(257), "Keys can be at most 256 characters."],
    ] as const) {
      await screen.getByLabel("Key").fill(key);
      await add.tap();
      await expect(screen.getByText(reason, { exact: false })).toBeVisible();
    }

    await screen.getByLabel("Key").fill("lower_case");
    await screen.getByLabel("Value").fill("é".repeat(32_769)); // Two bytes each: just over 64 KiB.
    await add.tap();
    await expect(screen.getByText("Values can be at most 64 KB.")).toBeVisible();

    await screen.getByLabel("Value").fill("é".repeat(32_768));
    await add.tap();
    await screen.getByRole("button", "Show value of LOWER_CASE").waitFor();
    expect(await project.read()).toEqual({ TAKEN: "1", LOWER_CASE: "é".repeat(32_768) });
  });

  test("an awkward value reaches the app exactly as it was typed", async ({
    app,
    computer,
    me,
    newProject,
    screen,
  }) => {
    const value = `-----BEGIN KEY-----\n  a$HOME \`id\` "x" 'y' \\n # not a comment\n\nπ🔑=\n-----END KEY-----\n`;
    const project = await newProject({ dev: { FIRST: "1" } });
    await app.open(`/${me.org}/${project.slug}/dev`);
    await screen.getByRole("button", "Add secret").tap();
    await screen.getByLabel("Key").fill("PEM");
    await screen.getByLabel("Value").fill(value);
    await screen.getByRole("button", "Add to dev").tap();
    await screen.getByRole("button", "Show value of PEM").waitFor();

    const env = { HUSH_TOKEN: project.token };
    const target = ["-p", project.slug, "-e", "dev"];
    const print = "process.stdout.write(process.env.PEM)";
    expect((await computer.hush(["run", ...target, "--", "node", "-e", print], { env })).stdout).toBe(value);

    // The file it writes means the same to a shell.
    await computer.hush(["pull", ...target, "--format", "shell", "-o", "env.sh"], { env });
    expect((await computer.run("sh", ["-c", `. ./env.sh; export PEM; node -e '${print}'`])).stdout).toBe(value);
    // A .env file has no agreed way to write quotes, so hush refuses instead of writing something else.
    const refused = await computer.hush(["pull", ...target, "-o", ".env"], { env });
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain("cannot serialize PEM as dotenv");
    expect((await computer.run("ls", [".env"])).code).not.toBe(0);
  });

  test("the filter finds keys, says when there are none, and clears", async ({ app, me, newProject, screen }) => {
    const project = await newProject({ dev: { STRIPE_KEY: "1", STRIPE_HOOK: "2", DATABASE_URL: "3" } });
    await app.open(`/${me.org}/${project.slug}/dev`);
    const rows = screen.getByRole("button", /^Show value of/);
    await expect(rows).toHaveCount(3);
    await screen.getByLabel("Filter keys").fill("stripe");
    await expect(rows).toHaveCount(2);
    await screen.getByLabel("Filter keys").fill("nothing");
    await expect(rows).toHaveCount(0);
    await screen.getByRole("button", "Clear filter").tap();
    await expect(rows).toHaveCount(3);
  });

  test("keys another environment has can be filled in, or left out", async ({ app, me, newProject, screen }) => {
    const project = await newProject({ dev: { ONE: "d1", TWO: "d2" }, prod: { ONE: "p1" }, staging: { THREE: "s3" } });
    await app.open(`/${me.org}/${project.slug}/prod`);
    await screen.getByRole("button", "Fill missing").tap();
    const sheet = screen.getByRole("dialog");
    await sheet.getByLabel("TWO", { exact: false }).fill("p2");
    await sheet.getByRole("button", "Add 1 secret to prod").tap();

    await expect(screen.getByRole("button", "Show value of TWO")).toBeVisible();
    expect(await project.read("prod")).toEqual({ ONE: "p1", TWO: "p2" });
  });

  test("copying from another environment keeps what is already there unless told otherwise", async ({
    app,
    me,
    newProject,
    screen,
  }) => {
    const project = await newProject({ dev: { ONE: "d1", TWO: "d2" }, prod: { ONE: "p1" } });
    await app.open(`/${me.org}/${project.slug}/prod`);
    const dialog = screen.getByRole("dialog");
    await choose(screen, "More actions for prod", "Copy from another environment");
    await pick(screen, "Source environment", "dev");
    await dialog.getByRole("button", "Copy 1 secret to prod").tap();
    await dialog.waitFor({ state: "hidden" });
    expect(await project.read("prod")).toEqual({ ONE: "p1", TWO: "d2" });

    await choose(screen, "More actions for prod", "Copy from another environment");
    await pick(screen, "Source environment", "dev");
    await dialog.getByLabel("Overwrite keys that already exist").tap();
    await dialog.getByRole("button", "Copy 2 secrets to prod").tap();
    await dialog.waitFor({ state: "hidden" });
    expect(await project.read("prod")).toEqual({ ONE: "d1", TWO: "d2" });
  });
});
