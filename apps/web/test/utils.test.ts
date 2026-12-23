import { expect, test } from "bun:test";
import { safeNext } from "../lib/utils";

test("safeNext keeps same-origin paths", () => {
  for (const p of ["/", "/acme", "/acme/api?env=dev&x=1", "/acme/audit#top", "/a%2Fb"]) expect(safeNext(p)).toBe(p);
});

test("safeNext never returns a target that leaves the origin", () => {
  const bad = [
    null,
    undefined,
    "",
    "acme",
    "https://evil.example",
    "javascript:alert(1)",
    "//evil.example",
    "/\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/\r\\evil.example",
    "/\t\\evil.example",
    "/.//evil.example",
    "/x/..//evil.example",
    "//",
    "/\t/[",
  ];
  for (const n of bad) {
    const out = safeNext(n);
    expect(out).toBe("/");
    expect(new URL(out, "https://hush.example").origin).toBe("https://hush.example");
  }
});
