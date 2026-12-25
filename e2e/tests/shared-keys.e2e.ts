import { choose, confirmWithPassword, expect, pick, test } from "./support/fixtures.ts";

const VAULT = "@shared";

test.describe("shared keys", () => {
  test("one value is used by two projects, changed once, and unlinked in one of them", async ({
    app,
    me,
    newProject,
    screen,
  }) => {
    const [shop, blog] = [await newProject({ dev: { OWN: "1" } }), await newProject()];
    await app.open(`/${me.org}/shared`);
    await screen.getByRole("button", "Add shared key").first().tap();
    await screen.getByLabel("Key").fill("OPENAI_API_KEY");
    await screen.getByLabel("Value").fill("sk-first");
    await screen.getByRole("button", "Save shared key").tap();
    await expect(screen.getByText("Saved the shared key OPENAI_API_KEY for dev, staging, prod.").first()).toBeVisible();
    // Linking comes next, so the new key opens.
    await expect(screen.getByRole("button", "Link projects")).toBeVisible();

    await app.open(`/${me.org}/${shop.slug}/dev`);
    await screen.getByRole("button", "Add secret").tap();
    await screen.getByRole("button", "Use a shared key").tap();
    await screen.getByRole("checkbox", "OPENAI_API_KEY").tap();
    await screen.getByRole("button", "Use 1 shared key").tap();
    await expect(screen.getByText("OPENAI_API_KEY in dev now uses a shared key.")).toBeVisible();
    expect(await shop.read()).toEqual({ OWN: "1", OPENAI_API_KEY: "sk-first" });

    // Under another name.
    await app.open(`/${me.org}/${blog.slug}/dev`);
    await choose(screen, "More actions for dev", "Use shared keys");
    await screen.getByRole("checkbox", "OPENAI_API_KEY").tap();
    await screen.getByLabel("Name here").fill("OPENAI_KEY");
    await screen.getByRole("button", "Use 1 shared key").tap();
    await expect(screen.getByRole("button", "Show value of OPENAI_KEY")).toBeVisible();
    expect(await blog.read()).toEqual({ OPENAI_KEY: "sk-first" });
    await screen.getByRole("button", "Show value of OPENAI_KEY").tap();
    await confirmWithPassword(screen, me.password);
    await expect(screen.getByText("sk-first")).toBeVisible();

    await app.open(`/${me.org}/shared`);
    await screen.getByRole("button", "OPENAI_API_KEY").tap();
    await choose(screen, "More actions for dev", "Edit value");
    await expect(screen.getByText("This changes 2 environments.")).toBeVisible();
    await screen.getByLabel("New value").fill("sk-second");
    await screen.getByRole("button", "Save to dev").tap();
    await expect(screen.getByText("Saved OPENAI_API_KEY to dev as v2.")).toBeVisible();
    expect(await shop.read()).toEqual({ OWN: "1", OPENAI_API_KEY: "sk-second" });
    expect(await blog.read()).toEqual({ OPENAI_KEY: "sk-second" });

    await screen.getByRole("button", `Unlink in ${shop.slug} dev`).tap();
    await screen.getByRole("button", "Unlink and keep the value").tap();
    await expect(screen.getByRole("button", `Unlink in ${shop.slug} dev`)).toHaveCount(0);
    expect(await shop.read()).toEqual({ OWN: "1", OPENAI_API_KEY: "sk-second" });
  });

  test("a value of its own is only replaced when you say so, and a used key can't be deleted", async ({
    app,
    me,
    newProject,
    newToken,
    screen,
    services: { hush },
  }) => {
    const project = await newProject({ dev: { TOKEN: "mine" } });
    const token = await newToken();
    const path = `/v1/orgs/${me.org}/projects/${VAULT}/envs/dev/secrets/TOKEN`;
    expect((await hush.call(token, "PUT", path, { value: "shared" })).status).toBeLessThan(300);

    await app.open(`/${me.org}/${project.slug}/dev`);
    await choose(screen, "More actions for dev", "Use shared keys");
    await screen.getByRole("checkbox", "TOKEN").tap();
    await expect(screen.getByText("TOKEN already has a value in dev.")).toBeVisible();
    await expect(screen.getByRole("button", "Use 1 shared key")).toBeDisabled();
    expect(await project.read()).toEqual({ TOKEN: "mine" });
    await screen.getByRole("checkbox", "Replace with the shared key").tap();
    await screen.getByRole("button", "Use 1 shared key").tap();
    await expect(screen.getByText("TOKEN in dev now uses a shared key.")).toBeVisible();
    expect(await project.read()).toEqual({ TOKEN: "shared" });

    // Removing it here leaves the shared key alone, and Undo links it again.
    await choose(screen, "More actions for TOKEN", "Delete");
    await screen.getByRole("button", "Delete from dev").tap();
    await screen.getByRole("button", "Undo").tap();
    await expect(screen.getByText("Linked TOKEN in dev again.")).toBeVisible();
    expect(await project.read()).toEqual({ TOKEN: "shared" });

    await choose(screen, "More actions for TOKEN", "Open shared key");
    // The page before has a button of the same name.
    await screen.getByRole("button", "Link projects").waitFor();
    await screen.getByRole("button", "More actions for dev").tap();
    await expect(screen.getByRole("menuitem", "Delete, once nothing uses it")).toBeDisabled();
  });

  test("projects are linked from the shared key, each environment with its own value", async ({
    app,
    me,
    newProject,
    newToken,
    screen,
    services: { hush },
  }) => {
    const [shop, blog] = [await newProject(), await newProject()];
    const token = await newToken();
    const made = await hush.call(me, "POST", `/v1/orgs/${me.org}/projects/${blog.slug}/envs`, {
      slug: "preview",
      name: "preview",
    });
    expect(made.status).toBe(201);
    for (const env of ["dev", "prod"]) {
      const path = `/v1/orgs/${me.org}/projects/${VAULT}/envs/${env}/secrets/API_KEY`;
      expect((await hush.call(token, "PUT", path, { value: `sk-${env}` })).status).toBeLessThan(300);
    }

    await app.open(`/${me.org}/shared`);
    await screen.getByRole("button", "API_KEY").tap();
    await screen.getByRole("button", "Link projects").tap();
    await screen.getByRole("checkbox", `${shop.slug} dev`).tap();
    await screen.getByRole("checkbox", `${shop.slug} prod`).tap();
    await screen.getByRole("checkbox", `${blog.slug} preview`).tap();
    // The shared key has nothing for preview, so hush asks instead of guessing.
    await expect(screen.getByRole("button", "Link 3 environments")).toBeDisabled();
    await pick(screen, "There is no value for preview. Use the one for", "dev");
    await screen.getByRole("button", "Link 3 environments").tap();
    await expect(screen.getByText("API_KEY in 3 environments now uses the shared key.")).toBeVisible();
    await expect(screen.getByRole("button", `Unlink in ${blog.slug} preview`)).toBeVisible();
    expect(await shop.read("dev")).toEqual({ API_KEY: "sk-dev" });
    expect(await shop.read("prod")).toEqual({ API_KEY: "sk-prod" });
    expect(await shop.read("staging")).toEqual({});
    expect(await blog.read("preview")).toEqual({ API_KEY: "sk-dev" });

    await screen.getByRole("button", "Link projects").tap();
    await expect(screen.getByRole("checkbox", `${shop.slug} dev, linked`)).toBeDisabled();
  });

  test("linking from the shared key writes nothing until you agree to replace a value", async ({
    app,
    me,
    newProject,
    newToken,
    screen,
    services: { hush },
  }) => {
    const [shop, blog] = [await newProject({ dev: { TOKEN: "mine" } }), await newProject()];
    const path = `/v1/orgs/${me.org}/projects/${VAULT}/envs/dev/secrets/TOKEN`;
    expect((await hush.call(await newToken(), "PUT", path, { value: "shared" })).status).toBeLessThan(300);

    await app.open(`/${me.org}/shared?key=TOKEN`);
    await screen.getByRole("button", "Link projects").tap();
    await screen.getByRole("checkbox", `${shop.slug} dev`).tap();
    await screen.getByRole("checkbox", `${blog.slug} dev`).tap();
    await screen.getByRole("button", "Link 2 environments").tap();
    await expect(
      screen.getByText(`TOKEN already has a value in ${shop.slug} dev. Nothing was linked yet.`),
    ).toBeVisible();
    await expect(screen.getByRole("button", "Link 2 environments")).toBeDisabled();
    expect(await shop.read()).toEqual({ TOKEN: "mine" });
    expect(await blog.read()).toEqual({});

    await screen.getByRole("checkbox", "Replace with the shared key").tap();
    await screen.getByRole("button", "Link 2 environments").tap();
    await expect(screen.getByText("TOKEN in 2 environments now uses the shared key.")).toBeVisible();
    expect(await shop.read()).toEqual({ TOKEN: "shared" });
    expect(await blog.read()).toEqual({ TOKEN: "shared" });
  });

  test("the overview of a project links a shared key in the environment you choose", async ({
    app,
    me,
    newProject,
    newToken,
    screen,
    services: { hush },
  }) => {
    const project = await newProject();
    const path = `/v1/orgs/${me.org}/projects/${VAULT}/envs/staging/secrets/API_KEY`;
    expect((await hush.call(await newToken(), "PUT", path, { value: "sk-staging" })).status).toBeLessThan(300);

    await app.open(`/${me.org}/${project.slug}`);
    await choose(screen, `More actions for ${project.slug}`, "Use shared keys");
    await screen.getByRole("menuitem", "staging").tap();
    await screen.getByRole("checkbox", "API_KEY").tap();
    await screen.getByRole("button", "Use 1 shared key").tap();
    await expect(screen.getByText("API_KEY in staging now uses a shared key.")).toBeVisible();
    expect(await project.read("staging")).toEqual({ API_KEY: "sk-staging" });
    expect(await project.read("dev")).toEqual({});
  });
});
