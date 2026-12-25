import { describe, expect, test } from "bun:test";
import { RESERVED_ORG_SLUGS } from "@hush/shared";
import { INTRO_PAGES, playIntro } from "../lib/intro";

const plays = (path: string) => INTRO_PAGES.test(path);

describe("the first-load animation", () => {
  test("may play on the landing page and in the dashboard", () => {
    for (const path of ["/", "/acme", "/acme/shop", "/acme/shop/dev", "/acme/audit", "/acme/vercel", "/login-team"]) {
      expect(plays(path)).toBe(true);
    }
  });

  test("stays away from pages where someone is busy, and from hush's own addresses", () => {
    for (const path of [
      "/login",
      "/login/code",
      "/login/sign-up",
      "/security",
      "/privacy",
      "/terms",
      "/agents",
      "/connect",
      "/connect/x",
      "/vercel/callback",
      "/_design",
    ]) {
      expect(plays(path)).toBe(false);
    }
    // `cli`, `email` and `fonts` hold files, not pages.
    for (const slug of RESERVED_ORG_SLUGS.filter((s) => !["cli", "email", "fonts"].includes(s))) {
      expect(plays(`/${slug}`)).toBe(false);
    }
  });

  test("can sit inside an inline script", () => {
    expect(String(playIntro)).not.toMatch(/<\/script|<!--/i);
  });
});
