import { describe, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import { config, proxy } from "../proxy";

const at = (path: string, signedIn = false) =>
  proxy(
    new NextRequest(`https://hush.example${path}`, signedIn ? { headers: { cookie: "hush.session_token=x.y" } } : {}),
  );
const matched = (path: string) => new RegExp(`^${config.matcher[0]}$`).test(path);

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
    for (const path of [
      "/terms",
      "/privacy",
      "/security",
      "/agents",
      "/agents.md",
      "/login",
      "/login/code",
      "/install",
    ]) {
      expect(at(path).headers.get("x-middleware-next")).toBe("1");
    }
    for (const path of [
      "/open",
      "/acme",
      "/security-team",
      "/agents/x",
      "/agentsxmd",
      "/terms/x",
      "/acme/security",
      "/loginx",
    ]) {
      expect(at(path).headers.get("location")).toStartWith("https://hush.example/login?next=");
    }
    for (const path of [
      "/favicon.ico",
      "/icon.svg",
      "/apple-touch-icon.png",
      "/opengraph-image.png",
      "/_next/static/x",
      "/_vercel/insights/script.js",
    ]) {
      expect(matched(path)).toBe(false);
    }
    for (const path of ["/", "/login", "/terms", "/acme/shop"]) expect(matched(path)).toBe(true);
  });

  test("every page gets a script policy with its own nonce, which Next sees too", () => {
    const nonces = ["/", "/login", "/acme"].flatMap((path) =>
      [at(path), at(path, true)].map((res) => {
        const csp = res.headers.get("content-security-policy") ?? "";
        const nonce = /script-src 'self' 'nonce-([A-Za-z0-9+/=]{24})' 'strict-dynamic';/.exec(csp)?.[1];
        expect(nonce).toBeString();
        for (const rule of ["frame-ancestors 'none'", "connect-src 'self';", "base-uri 'none'", "object-src 'none'"]) {
          expect(`${csp};`).toContain(rule);
        }
        expect(csp).not.toContain("unsafe-eval");
        const passedOn = res.headers.get("x-middleware-request-x-nonce");
        if (passedOn) expect(passedOn).toBe(nonce as string);
        return nonce;
      }),
    );
    expect(new Set(nonces).size).toBe(6);
  });

  test("a caller cannot choose the nonce", () => {
    const res = proxy(new NextRequest("https://hush.example/login", { headers: { "x-nonce": "chosen" } }));
    expect(res.headers.get("x-middleware-request-x-nonce")).not.toBe("chosen");
  });
});
