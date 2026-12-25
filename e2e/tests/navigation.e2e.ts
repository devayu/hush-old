import { WEB_PORT } from "../services/hush.ts";
import { expect, test } from "./support/fixtures.ts";
import { playwright } from "./support/playwright.ts";

const keys = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`KEY_${String(i).padStart(2, "0")}`, "1"]));

test.describe("moving between pages", () => {
  test("back returns to the same rows and the same link, and a link opens its page at the top", async ({
    app,
    browser,
    me,
    newProject,
    screen,
  }) => {
    const project = await newProject({ dev: keys });
    const path = `/${me.org}/${project.slug}/dev`;
    const scrolled = () => browser.evaluate(() => document.querySelector("#content .pane-scroll")?.scrollTop ?? null);
    const focused = () => browser.evaluate(() => document.activeElement?.getAttribute("href") ?? null);

    await app.open(`/${me.org}`);
    const card = playwright().page.locator(`#content a[href="/${me.org}/${project.slug}"]`).first();
    await card.press("Enter");
    await screen.getByRole("link", "dev").waitFor();
    await playwright().page.goBack();
    await screen.getByRole("heading", "Projects").waitFor();
    await expect.poll(focused).toBe(`/${me.org}/${project.slug}`);

    await app.open(path);
    await screen.getByRole("button", "Show value of KEY_00").waitFor();
    await browser.evaluate(() => {
      document.querySelector("#content .pane-scroll")?.scrollTo(0, 300);
      return true;
    });
    await expect.poll(scrolled).toBe(300);
    await screen.getByRole("link", "Audit log").tap();
    await screen.getByRole("heading", "Audit log").waitFor();
    await playwright().page.goBack();
    await screen.getByRole("heading", project.slug).waitFor();
    await expect.poll(scrolled).toBe(300);

    await screen.getByRole("link", "staging").tap();
    await expect(screen.getByRole("link", "staging")).toHaveAttribute("aria-current", "page");
    await screen.getByRole("link", "dev").tap();
    await screen.getByRole("button", "Show value of KEY_00").waitFor();
    expect(await scrolled()).toBe(0);
  });

  test("a page that is not there still answers 404, and one that needs a sign-in sends you there", async ({
    me,
    newProject,
  }) => {
    await newProject(); // Without one, the first page is the setup.
    const open = (path: string, cookie = me.cookies.map((c) => `${c.name}=${c.value}`).join("; ")) =>
      fetch(`http://localhost:${WEB_PORT}${path}`, { headers: { cookie }, redirect: "manual" });
    expect((await open(`/${me.org}`)).status).toBe(200);
    expect((await open(`/${me.org}-other`)).status).toBe(404);
    const away = await open(`/${me.org}`, "");
    expect(away.status).toBe(307);
    expect(away.headers.get("location")).toContain("/login");
  });
});
