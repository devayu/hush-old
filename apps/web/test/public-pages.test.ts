import { describe, expect, test } from "bun:test";
import { visitUrl } from "../lib/public-pages";

const at = (path: string) => visitUrl(`https://hush.example${path}`);

describe("counting visits", () => {
  test("public pages count, with the campaign they came from", () => {
    expect(at("/")).toBe("https://hush.example/");
    expect(at("/login/sign-up")).toBe("https://hush.example/login/sign-up");
    expect(at("/?utm_source=x&ref=y#top")).toBe("https://hush.example/?utm_source=x");
  });

  test("the page someone wanted before signing in is not passed on", () => {
    expect(at("/login?next=%2Facme%2Fshop%2Fprod")).toBe("https://hush.example/login");
    expect(at("/login/reset?email=me%40x.dev")).toBe("https://hush.example/login/reset");
  });

  test("dashboard addresses are never counted: they hold org and project names", () => {
    for (const path of [
      "/acme",
      "/acme/shop/prod",
      "/acme/tokens",
      "/open",
      "/send",
      "/acme/login",
      "/security-team",
    ]) {
      expect(at(path)).toBe(null);
    }
  });
});
