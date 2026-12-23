import { describe, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import { config, proxy } from "../proxy";

const at = (path: string, signedIn = false) =>
  proxy(
    new NextRequest(`https://hush.example${path}`, signedIn ? { headers: { cookie: "hush.session_token=x.y" } } : {}),
  );
const guarded = (path: string) => new RegExp(`^${config.matcher[0]}$`).test(path);

describe("proxy", () => {
  test("visitors see the landing page, signed-in browsers their org", () => {
    expect(at("/").headers.get("x-middleware-next")).toBe("1");
    expect(at("/", true).headers.get("x-middleware-rewrite")).toBe("https://hush.example/open");
  });

  test("dashboard pages still need a session and come back after sign-in", () => {
    expect(at("/acme/shop?x=1").headers.get("location")).toBe("https://hush.example/login?next=%2Facme%2Fshop%3Fx%3D1");
    expect(at("/acme/shop", true).headers.get("x-middleware-next")).toBe("1");
  });

  test("only the public pages skip the check", () => {
    for (const path of ["/terms", "/privacy", "/security", "/agents", "/agents.md", "/login", "/opengraph-image.png"]) {
      expect(guarded(path)).toBe(false);
    }
    for (const path of ["/favicon.ico", "/icon.svg", "/apple-touch-icon.png"]) expect(guarded(path)).toBe(false);
    for (const path of [
      "/",
      "/open",
      "/acme",
      "/security-team",
      "/agents/x",
      "/agentsxmd",
      "/terms/x",
      "/acme/security",
    ]) {
      expect(guarded(path)).toBe(true);
    }
  });
});
