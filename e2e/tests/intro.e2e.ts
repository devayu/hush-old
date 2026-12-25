import type { Browser } from "@e2e-dev/web";
import type { User } from "../services/hush.ts";
import { expect, test } from "./support/fixtures.ts";
import { playwright } from "./support/playwright.ts";

/**
 * The other tests ask for reduced motion, so they never see the first-load animation. These open a browser of their own
 * that allows it.
 */
type Media = {
  reducedMotion?: "reduce" | "no-preference";
  contrast?: "more";
  forcedColors?: "active";
  javaScriptEnabled?: boolean;
};

async function visitor(browser: Browser, media: Media = {}, user?: User) {
  await browser.goto("/icon.svg");
  const { page: first, context: shared } = playwright();
  const context = await shared.browser()?.newContext({ reducedMotion: "no-preference", ...media });
  if (!context) throw new Error("the browser is not running");
  const url = (path: string) => new URL(path, first.url()).href;
  await context.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => route.abort());
  if (user) await context.addCookies(user.cookies.map((c) => ({ ...c, url: url("/") })));
  // Remembers that the animation started, however short it was on screen.
  await context.addInitScript(() => {
    new MutationObserver(() => {
      if (document.documentElement?.hasAttribute("data-intro")) (window as { played?: boolean }).played = true;
    }).observe(document, { attributes: true, subtree: true, attributeFilter: ["data-intro"] });
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => void errors.push(String(e)));
  page.on("console", (m) => void (/hydrat|Content Security Policy/i.test(m.text()) && errors.push(m.text())));
  return {
    page,
    errors,
    open: (path: string, from?: string) => page.goto(url(path), from ? { referer: url(from) } : {}),
    played: () => page.evaluate(() => (window as { played?: boolean }).played === true),
    running: () => page.evaluate(() => document.documentElement.hasAttribute("data-intro")),
    /** The clock of the page stands still, so the animation stays at its first picture. */
    async freeze() {
      await page.clock.install({ time: 0 });
      await page.clock.pauseAt(1000);
    },
    close: () => context.close(),
  };
}

test.describe("the first-load animation", () => {
  test("plays once on the landing page, then leaves", async ({ browser }) => {
    const tab = await visitor(browser);
    await tab.open("/");
    expect(await tab.played()).toBe(true);
    await expect.poll(tab.running).toBe(false);
    expect(await tab.page.locator(".intro").isVisible()).toBe(false);
    await tab.page.reload();
    expect(await tab.played()).toBe(false);
    expect(tab.errors).toEqual([]);
    await tab.close();
  });

  test("plays when the dashboard is opened, and not while moving through it", async ({ browser, me, newProject }) => {
    await newProject();
    const tab = await visitor(browser, {}, me);
    await tab.open(`/${me.org}`);
    expect(await tab.played()).toBe(true);
    await expect.poll(tab.running).toBe(false);
    await tab.page.evaluate(() => {
      (window as { played?: boolean }).played = false;
    });
    await tab.page.getByRole("link", { name: "Tokens" }).first().click();
    await tab.page.waitForURL(`**/${me.org}/tokens`);
    expect(await tab.played()).toBe(false);
    await tab.open(`/${me.org}/audit`);
    expect(await tab.played()).toBe(false);
    expect(tab.errors).toEqual([]);
    await tab.close();
  });

  test("a click, a key or the wheel ends it at once and still reaches the page", async ({ browser }) => {
    for (const input of ["click", "key", "wheel"] as const) {
      const tab = await visitor(browser);
      await tab.freeze();
      await tab.open("/");
      expect(await tab.running()).toBe(true);
      if (input === "click") {
        await tab.page.evaluate(() => {
          document.addEventListener("click", (e) => {
            e.preventDefault();
            (window as { hit?: string }).hit = (e.target as Element).closest("a")?.pathname;
          });
        });
        await tab.page.getByRole("link", { name: "Security" }).first().click();
        expect(await tab.page.evaluate(() => (window as { hit?: string }).hit)).toBe("/security");
      } else if (input === "key") {
        await tab.page.keyboard.press("Tab");
        expect(await tab.page.evaluate(() => document.activeElement?.textContent)).toBe("Skip to content");
      } else await tab.page.mouse.wheel(0, 300);
      await expect.poll(tab.running).toBe(false);
      await tab.close();
    }
  });

  test("draws the lock of the icon, block for block", async ({ browser }) => {
    const tab = await visitor(browser);
    await tab.freeze();
    // An even share of the line for each block, and a wide window with blocks to spare.
    for (const width of [1280, 2560]) {
      await tab.page.setViewportSize({ width, height: 860 });
      await tab.open("/");
      await tab.page.evaluate(() => sessionStorage.clear());
      await tab.page.clock.runFor(850);
      const wrong = await tab.page.evaluate(() => {
        const canvas = document.querySelector(".intro canvas") as HTMLCanvasElement;
        const icon = new OffscreenCanvas(16, 16).getContext("2d");
        const path = document.querySelector('header svg[viewBox="0 0 16 16"] path')?.getAttribute("d");
        if (!icon || !path) return ["no icon"];
        icon.fill(new Path2D(path), "evenodd");
        const left = canvas.width / 2 - 8;
        const top = canvas.height / 2 - 8;
        const drawn = canvas.getContext("2d")?.getImageData(left, top, 16, 16).data ?? [];
        const wanted = icon.getImageData(0, 0, 16, 16).data;
        return Array.from({ length: 256 }, (_, i) => i)
          .filter((i) => (drawn[i * 4] === 255) !== (wanted[i * 4 + 3] === 255))
          .map((i) => `${i % 16},${Math.floor(i / 16)}`);
      });
      expect(wrong).toEqual([]);
    }
    await tab.close();
  });

  test("goes away by itself when its script stops", async ({ browser }) => {
    const tab = await visitor(browser);
    await tab.freeze();
    await tab.open("/");
    expect(await tab.running()).toBe(true);
    const opacity = () =>
      tab.page.evaluate(() => getComputedStyle(document.querySelector(".intro") as Element).opacity);
    await expect.poll(opacity).toBe("0");
    expect(await tab.running()).toBe(true);
    await tab.close();
  });

  test("never shows without scripts, or to people who ask for less motion or more contrast", async ({ browser }) => {
    const off = await visitor(browser, { javaScriptEnabled: false });
    await off.open("/");
    expect(await off.page.getByRole("heading", { level: 1 }).isVisible()).toBe(true);
    expect(await off.page.locator(".intro").isVisible()).toBe(false);
    await off.close();
    for (const media of [{ reducedMotion: "reduce" }, { contrast: "more" }, { forcedColors: "active" }] as Media[]) {
      const tab = await visitor(browser, media);
      await tab.open("/");
      expect(await tab.played()).toBe(false);
      await tab.close();
    }
  });

  test("leaves sign-in, the legal pages and the Vercel answer alone", async ({ browser, me }) => {
    for (const [path, user] of [["/login"], ["/terms"], ["/security"], ["/vercel/callback", me]] as [string, User?][]) {
      const tab = await visitor(browser, {}, user);
      await tab.open(path);
      expect(await tab.played()).toBe(false);
      // It has not been seen yet, so the first page where it may play shows it.
      await tab.open("/");
      expect(await tab.played()).toBe(true);
      await tab.close();
    }
  });

  test("greets someone who has just signed in, and only once", async ({ browser, me }) => {
    const tab = await visitor(browser, {}, me);
    await tab.open(`/${me.org}`, "/login?next=/");
    expect(await tab.played()).toBe(true);
    await expect.poll(tab.running).toBe(false);
    await tab.open(`/${me.org}`, "/login?next=/");
    expect(await tab.played()).toBe(false);
    await tab.close();
  });

  test("waits for a tab that is behind another to be looked at", async ({ browser }) => {
    const tab = await visitor(browser);
    await tab.page.addInitScript(() => {
      let hidden = true;
      Object.defineProperty(document, "hidden", { get: () => hidden });
      (window as { look?: () => void }).look = () => {
        hidden = false;
        document.dispatchEvent(new Event("visibilitychange"));
      };
    });
    await tab.open("/");
    expect(await tab.played()).toBe(false);
    await tab.page.evaluate(() => (window as { look?: () => void }).look?.());
    await expect.poll(tab.played).toBe(true);
    await expect.poll(tab.running).toBe(false);
    await tab.close();
  });

  test("stays when the browser itself scrolls to a part of the page", async ({ browser }) => {
    const tab = await visitor(browser);
    await tab.freeze();
    await tab.open("/#features");
    await expect.poll(() => tab.page.evaluate(() => scrollY)).toBeGreaterThan(100);
    expect(await tab.running()).toBe(true);
    await tab.close();
  });

  test("does not greet a tab opened from hush, or add to a long wait", async ({ browser }) => {
    const second = await visitor(browser);
    await second.open("/", "/security");
    expect(await second.played()).toBe(false);
    await second.close();

    const slow = await visitor(browser);
    await slow.page.addInitScript(() => {
      performance.now = () => 3500;
    });
    await slow.open("/");
    expect(await slow.played()).toBe(false);
    await slow.close();
  });
});
