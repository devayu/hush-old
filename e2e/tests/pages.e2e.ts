import type { Browser } from "@e2e-dev/web";
import { WEB_PORT } from "../services/hush.ts";
import { expect, test } from "./support/fixtures.ts";
import { playwright } from "./support/playwright.ts";

const PUBLIC = ["/", "/login", "/login/sign-up", "/login/reset", "/security", "/privacy", "/terms", "/agents"];

/** Collects what the browser complains about: blocked scripts, crashes, failed requests. */
async function complaints(browser: Browser) {
  const found: string[] = [];
  const { page } = await opened(browser);
  page.on("console", (m) => void (m.type() === "error" && found.push(m.text())));
  page.on("pageerror", (e) => void found.push(String(e)));
  page.on("response", (r) => void (r.status() >= 400 && found.push(`${r.status()} ${r.url()}`)));
  return found;
}
/** The tab exists only after the first page. */
async function opened(browser: Browser) {
  await browser.goto("/icon.svg");
  return playwright();
}

/** What sticks out of the screen sideways, if the page can be scrolled that way. */
const overflow = (browser: Browser) =>
  browser.evaluate(() => {
    const root = document.documentElement;
    if (root.scrollWidth <= root.clientWidth) return null;
    const wide = [...document.querySelectorAll("body *")].filter(
      (e) => e.getBoundingClientRect().right > root.clientWidth + 1,
    );
    const last = wide.filter((e) => !wide.some((other) => other !== e && e.contains(other))).slice(0, 3);
    return `${location.pathname}: ${last.map((e) => `${e.tagName} "${e.textContent}" ${e.className}`).join(" | ")}`;
  });

test.describe("every page", () => {
  test("opens without errors or scripts the policy blocks, on a small phone too", async ({
    app,
    browser,
    me,
    newProject,
    screen,
  }) => {
    const project = await newProject({
      dev: { [`A_${"LONG_".repeat(14)}KEY`]: "1", API_KEY: "2" },
      prod: { API_KEY: "3" },
    });
    const found = await complaints(browser);
    const mine = ["", "/tokens", "/audit", "/vercel", `/${project.slug}`, `/${project.slug}/dev`];
    for (const path of mine.map((p) => `/${me.org}${p}`)) {
      await browser.setViewport({ width: 1280, height: 860 });
      await app.open(path);
      await expect(screen.getByRole("heading").first()).toBeVisible();
      await expect(screen.getByText(/^API · \d+ ms$/)).toBeVisible();
      await browser.setViewport({ width: 320, height: 640 });
      await expect.poll(() => overflow(browser)).toBe(null);
    }
    await browser.clearCookies();
    for (const path of PUBLIC) {
      await browser.setViewport({ width: 1280, height: 860 });
      await app.open(path);
      await expect(screen.getByRole("heading").first()).toBeVisible();
      await browser.setViewport({ width: 320, height: 640 });
      await expect.poll(() => overflow(browser)).toBe(null);
    }
    expect(found).toEqual([]);
  });

  test("the landing page says what hush is, how it works and why to choose it", async ({ app, browser, screen }) => {
    await browser.setViewport({ width: 390, height: 844 });
    await app.open("/");
    const { page } = playwright();
    const what = page.getByText(/^hush is a secrets manager for developers\./);
    await expect(screen.getByText(/^hush is a secrets manager for developers\./)).toBeVisible();
    // Without scrolling, also on a phone.
    const box = await what.boundingBox();
    expect((box?.y ?? 9999) + (box?.height ?? 0)).toBeLessThan(844);
    const commands = page.locator("section[aria-labelledby=how] code");
    expect(await commands.allTextContents()).toEqual(["hush up", "hush run"]);
    await expect(screen.getByText("Kept encrypted")).toBeVisible();
    const reasons = page.locator("section[aria-labelledby=why] h3");
    expect(await reasons.allTextContents()).toEqual(["Free, with no paid plan", "Develop without a connection"]);
    // Everything between the hero and the footer stays quick to read.
    const words = await page.locator("main > section:not(:first-child)").evaluateAll((all) => {
      // biome-ignore lint/performance/useDomNodeTextContent: textContent joins the words of neighbouring boxes.
      const count = (el: Element) => (el as HTMLElement).innerText?.split(/\s+/).filter(Boolean).length ?? 0;
      const sum = (els: Iterable<Element>) => [...els].reduce((n, el) => n + count(el), 0);
      // Copies that only move are not there to be read.
      const copies = all.flatMap((el) => [...el.querySelectorAll("[aria-hidden=true]:not([aria-hidden=true] *)")]);
      return sum(all) - sum(copies);
    });
    expect(words).toBeLessThan(160);
    // The licence does not allow selling hush, so it is not open source.
    for (const path of ["/", "/security"]) {
      await app.open(path);
      expect(await page.locator("body").textContent()).not.toMatch(/open.source/i);
    }
  });

  test("the landing page fits every width", async ({ app, browser }) => {
    await app.open("/");
    for (const width of [320, 390, 768, 1024, 1440, 2560]) {
      await browser.setViewport({ width, height: 800 });
      expect(await browser.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  });

  test("the features come in when scrolled to, and stand there at once with reduced motion", async ({ app }) => {
    await app.open("/security");
    const { page } = playwright();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await app.open("/");
    const section = page.locator("section[aria-labelledby=features]");
    const first = section.getByRole("heading", { name: /See every key/ });
    const opacity = () => first.evaluate((el) => getComputedStyle(el.closest(".reveal") ?? el).opacity);
    await expect.poll(() => section.getAttribute("data-reveal")).toBe("wait");
    expect(await opacity()).toBe("0");
    await section.scrollIntoViewIfNeeded();
    await first.scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, 400);
    await expect.poll(() => section.getAttribute("data-reveal")).toBe("in");
    await expect.poll(opacity).toBe("1");

    await page.emulateMedia({ reducedMotion: "reduce" });
    await app.open("/");
    expect(await section.getAttribute("data-reveal")).toBe(null);
    expect(await opacity()).toBe("1");
    const moving = () =>
      section.evaluate(
        (el) =>
          el
            .getAnimations({ subtree: true })
            .filter((a) => a instanceof CSSAnimation && a.animationName !== "q-fade-in").length,
      );
    expect(await moving()).toBe(0);
  });

  test("another page arrives in parts, and keys 1 to 9 never wait for it", async ({ app, me, newProject }) => {
    const project = await newProject();
    await app.open(`/${me.org}`);
    const { page } = playwright();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(() => {
      const seen: string[] = [];
      Object.assign(window, { seen });
      document.addEventListener("animationstart", (e) => {
        const part = e.target as Element;
        const moves = getComputedStyle(part).animationDuration !== "0s";
        if (e.animationName === "workspace-arrive" && moves) seen.push(part.tagName);
      });
    });
    const arrived = () => page.evaluate(() => (window as unknown as { seen: string[] }).seen.splice(0));

    await page.getByRole("link", { name: "Tokens" }).first().click();
    await page.getByRole("heading", { level: 1, name: "API tokens" }).waitFor();
    await expect.poll(async () => (await arrived()).includes("HEADER")).toBe(true);
    // From the side the tab went to, and back from the other.
    const side = () => page.evaluate(() => document.documentElement.style.getPropertyValue("--arrive-x"));
    expect(await side()).toBe("32px");
    await page.getByRole("link", { name: "Projects", exact: true }).first().click();
    await page.getByRole("heading", { level: 1, name: "Projects" }).waitFor();
    expect(await side()).toBe("-32px");

    await page.goto(new URL(`/${me.org}/${project.slug}`, page.url()).href);
    const tabs = page.getByRole("navigation", { name: "Environments" });
    await page.evaluate(() => {
      const seen: string[] = [];
      Object.assign(window, { seen });
      document.addEventListener("animationstart", (e) => {
        const part = e.target as Element;
        const moves = getComputedStyle(part).animationDuration !== "0s";
        if (e.animationName === "workspace-arrive" && moves) seen.push(part.tagName);
      });
    });
    await page.waitForTimeout(500);
    await arrived();
    await tabs.getByRole("link", { name: "dev" }).click();
    await page.waitForURL(`**/${project.slug}/dev`);
    // What is under the tabs, and not the title.
    const parts: string[] = [];
    await expect
      .poll(async () => {
        parts.push(...(await arrived()));
        return parts.length;
      })
      .toBeGreaterThan(0);
    expect(parts).not.toContain("HEADER");
    await page.waitForTimeout(400);
    await arrived();
    await page.keyboard.press("2");
    await page.waitForURL((url) => !url.pathname.endsWith("/dev"));
    await page.waitForTimeout(400);
    expect(await arrived()).toEqual([]);
    // A click afterwards does not play it late.
    await page.getByRole("heading", { level: 1 }).click();
    await page.waitForTimeout(100);
    expect(await arrived()).toEqual([]);
    await page.emulateMedia({ reducedMotion: "reduce" });
  });

  test("the drawings repeat while they are on screen, and stop with a button or reduced motion", async ({ app }) => {
    await app.open("/security");
    const { page } = playwright();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await app.open("/");
    const why = page.locator("section[aria-labelledby=why]");
    const running = () =>
      why.evaluate(
        (el) =>
          el
            .getAnimations({ subtree: true })
            .filter(
              (a) => a instanceof CSSAnimation && a.animationName.startsWith("loop-") && a.playState === "running",
            ).length,
      );
    await expect.poll(() => why.getAttribute("data-live")).toBe("off");
    expect(await running()).toBe(0);
    await why.scrollIntoViewIfNeeded();
    await expect.poll(running).toBe(2);
    await page.getByRole("button", { name: "Pause motion" }).click();
    await why.scrollIntoViewIfNeeded();
    await expect.poll(running).toBe(0);
    await page.getByRole("button", { name: "Play motion" }).click();
    await why.scrollIntoViewIfNeeded();
    await expect.poll(running).toBe(2);

    // The lines of the file slide through the first drawing.
    const how = page.locator("section[aria-labelledby=how]");
    const travelling = () =>
      how.evaluate(
        (el) =>
          el
            .getAnimations({ subtree: true })
            .filter(
              (a) => a instanceof CSSAnimation && a.animationName.startsWith("flow-") && a.playState === "running",
            ).length,
      );
    await how.scrollIntoViewIfNeeded();
    await expect.poll(travelling).toBeGreaterThan(6);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(travelling).toBe(0);
    expect(await running()).toBe(0);
    expect(await how.locator("button").isVisible()).toBe(false);
  });

  test("a public page opens over the last one, but not over a password or with reduced motion", async ({ app }) => {
    await app.open("/");
    const { page } = playwright();
    await page.evaluate(() => {
      const wipes: string[] = [];
      Object.assign(window, { wipes });
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args: Parameters<typeof animate>) {
        const on = (args[1] as KeyframeAnimationOptions | undefined)?.pseudoElement;
        if (on === "::view-transition-new(root)") {
          // The last page is still there to be covered.
          wipes.push(getComputedStyle(document.documentElement, "::view-transition-old(root)").display);
        }
        return animate.apply(this, args);
      };
    });
    const wipes = () => page.evaluate(() => (window as unknown as { wipes: string[] }).wipes.splice(0));
    const wiping = () => page.evaluate(() => document.documentElement.dataset.wipe !== undefined);
    const go = async (name: string, title: RegExp) => {
      await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name }).click();
      await page.getByRole("heading", { level: 1, name: title }).waitFor();
    };
    await go("Security", /secures things/);
    expect(await wipes()).toEqual([]);

    await page.emulateMedia({ reducedMotion: "no-preference" });
    await go("Agents", /./);
    await page.waitForURL("**/agents");
    await expect.poll(wipes).toEqual(["block"]);
    await expect.poll(wiping).toBe(false);

    await go("Sign in", /./);
    await page.waitForURL("**/login");
    await expect.poll(wipes).toEqual(["block"]);
    await expect.poll(wiping).toBe(false);
    await page.getByLabel("Password", { exact: true }).fill("not-a-real-password");
    await page.getByRole("button", { name: /show password/i }).click();
    // Goes back to the landing page through the wordmark, with the password readable.
    await page.evaluate(() => {
      const link = document.createElement("a");
      link.href = "/terms";
      link.id = "leave";
      link.textContent = "Terms";
      link.addEventListener("click", (e) => e.preventDefault());
      document.body.append(link);
    });
    await page.locator("#leave").click({ force: true });
    expect(await wiping()).toBe(false);
    await page.emulateMedia({ reducedMotion: "reduce" });
  });

  test("links on the public pages lead somewhere", async ({ app, browser }) => {
    const links = new Set<string>();
    for (const path of PUBLIC) {
      await app.open(path);
      const here = await browser.evaluate(() =>
        [...document.querySelectorAll("a[href]")].map((a) => (a as HTMLAnchorElement).href),
      );
      for (const link of here) if (new URL(link).host === `localhost:${WEB_PORT}`) links.add(link.replace(/#.*/, ""));
    }
    expect(links.size).toBeGreaterThan(5);
    const broken: string[] = [];
    await Promise.all(
      [...links].map(async (link) => {
        const { status } = await fetch(link);
        if (status >= 400) broken.push(`${status} ${link}`);
      }),
    );
    expect(broken).toEqual([]);
  });

  test("cannot be put in a frame, and only runs its own scripts", async ({ newProject, me }) => {
    const project = await newProject();
    for (const path of [...PUBLIC, `/${me.org}/${project.slug}`]) {
      const { headers } = await fetch(`http://localhost:${WEB_PORT}${path}`, {
        headers: { cookie: me.cookies.map((c) => `${c.name}=${c.value}`).join("; ") },
      });
      const policy = headers.get("content-security-policy") ?? "";
      expect(policy).toContain("frame-ancestors 'none'");
      expect(policy).toMatch(/script-src [^;]*'nonce-/);
      expect(policy.match(/script-src [^;]*/)?.[0]).not.toContain("unsafe-eval");
      expect(headers.get("x-frame-options")).toBe("DENY");
    }
  });

  test("the chosen theme stays", async ({ app, browser, me, newProject, screen }) => {
    await newProject();
    await app.open(`/${me.org}`);
    const dark = () => browser.evaluate(() => document.documentElement.classList.contains("dark"));
    const before = await dark();
    await screen.getByRole("button", /^Switch to (dark|light) theme$/).tap();
    await expect.poll(dark).toBe(!before);
    await app.open(`/${me.org}/tokens`);
    expect(await dark()).toBe(!before);
  });

  test("the instructions for coding agents are plain text and name real commands", async ({ computer }) => {
    const res = await fetch(`http://localhost:${WEB_PORT}/agents.md`);
    expect(res.headers.get("content-type")).toMatch(/text\/(markdown|plain)/);
    const text = await res.text();
    const help = (await computer.hush(["--help"])).stdout;
    const used = new Set([...text.matchAll(/\bhush (login|logout|whoami|init|run|pull|push|ls|get|set|rm|import)\b/g)]);
    expect(used.size).toBeGreaterThan(3);
    for (const [command] of used) expect(help).toContain(command);
  });
});
