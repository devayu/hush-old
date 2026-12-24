import { describe, expect, test } from "bun:test";
import type { ProjectEnvStat } from "@hush/shared";
import {
  envCellState,
  envSummary,
  filterProjects,
  joinList,
  parseDays,
  relativeTime,
  slugify,
  tokenLimit,
  tokenPrefix,
  tokenStatus,
} from "../lib/format";
import { validatePasswordChange, validateProject } from "../lib/validation";

const env = (slug: string, position: number, secretCount: number, missingCount: number): ProjectEnvStat => ({
  slug,
  name: slug,
  position,
  secretCount,
  missingCount,
});

describe("slugify", () => {
  test("lowercases, strips marks, collapses separators", () => {
    expect(slugify("Billing API")).toBe("billing-api");
    expect(slugify("  Café — Crème Brûlée!! ")).toBe("cafe-creme-brulee");
    expect(slugify("---")).toBe("");
  });
  test("cuts to 63 without a trailing hyphen", () => {
    const s = slugify(`${"a".repeat(62)} b`);
    expect(s.length).toBeLessThanOrEqual(63);
    expect(s.endsWith("-")).toBe(false);
  });
});

describe("env strip", () => {
  test("reads missingCount, not raw counts", () => {
    expect(envCellState(env("dev", 0, 3, 0))).toBe("set");
    expect(envCellState(env("dev", 0, 3, 1))).toBe("missing");
    expect(envCellState(env("dev", 0, 0, 0))).toBe("empty");
  });
  test("summary: worst env, All set, No secrets", () => {
    expect(envSummary({ secretCount: 0, envs: [env("dev", 0, 0, 0)] })).toEqual({ kind: "none", text: "No secrets" });
    expect(envSummary({ secretCount: 2, envs: [env("dev", 0, 2, 0), env("prod", 2, 2, 0)] })).toEqual({
      kind: "ok",
      text: "All set",
    });
    expect(
      envSummary({ secretCount: 4, envs: [env("prod", 2, 1, 3), env("dev", 0, 4, 0), env("staging", 1, 2, 2)] }),
    ).toEqual({ kind: "behind", env: "prod", missing: 3 });
  });
});

describe("misc format", () => {
  test("joinList", () => {
    expect(joinList(["dev", "staging", "prod"])).toBe("dev, staging and prod");
    expect(joinList(["dev"])).toBe("dev");
  });
  test("relativeTime", () => {
    const now = Date.parse("2026-12-11T12:00:00Z");
    expect(relativeTime("2026-12-11T11:59:40Z", now)).toBe("just now");
    expect(relativeTime("2026-12-11T10:00:00Z", now)).toBe("2h ago");
    expect(relativeTime("2026-12-08T12:00:00Z", now)).toBe("3d ago");
  });
  test("filterProjects matches name or slug", () => {
    const ps = [
      { name: "Billing API", slug: "billing-api" },
      { name: "Web", slug: "web" },
    ];
    expect(filterProjects(ps, "BILL").map((p) => p.slug)).toEqual(["billing-api"]);
    expect(filterProjects(ps, "  ")).toHaveLength(2);
  });
  test("parseDays accepts whole numbers >= 1 only", () => {
    expect(parseDays("30")).toBe(30);
    expect(parseDays("0")).toBeNull();
    expect(parseDays("1.5")).toBeNull();
    expect(parseDays("-3")).toBeNull();
    expect(parseDays("")).toBeNull();
  });
});

describe("tokens", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  test("status", () => {
    expect(tokenStatus({ expiresAt: null, revokedAt: null }, now)).toEqual({ kind: "active" });
    expect(tokenStatus({ expiresAt: "2026-12-10T00:00:00Z", revokedAt: null }, now)).toEqual({ kind: "expired" });
    expect(tokenStatus({ expiresAt: "2026-12-23T12:00:00Z", revokedAt: null }, now)).toEqual({
      kind: "expiring",
      in: "12 days",
      soon: false,
    });
    expect(tokenStatus({ expiresAt: "2026-12-15T12:00:00Z", revokedAt: null }, now)).toMatchObject({ soon: true });
    const left = (iso: string) => tokenStatus({ expiresAt: iso, revokedAt: null }, now);
    expect(left("2026-12-12T12:00:00Z")).toMatchObject({ in: "24 hours", soon: true });
    expect(left("2026-12-11T13:00:00Z")).toMatchObject({ in: "1 hour" });
    expect(left("2026-12-11T12:44:30Z")).toMatchObject({ in: "45 minutes" });
    expect(left("2026-12-11T12:00:20Z")).toMatchObject({ in: "1 minute" });
    expect(tokenStatus({ expiresAt: null, revokedAt: "2026-12-01T00:00:00Z" }, now)).toEqual({ kind: "revoked" });
  });
  test("limit", () => {
    expect(tokenLimit({ projectSlug: null, envSlug: null })).toBe("All projects");
    expect(tokenLimit({ projectSlug: "demo", envSlug: null })).toBe("demo");
    expect(tokenLimit({ projectSlug: "demo", envSlug: "prod" })).toBe("demo · prod");
  });
});

describe("validation", () => {
  test("change password", () => {
    expect(validatePasswordChange({ current: "", next: "short", confirm: "" })).toEqual({
      current: "Enter your current password.",
      next: "Use at least 12 characters.",
    });
    expect(validatePasswordChange({ current: "a".repeat(12), next: "a".repeat(12), confirm: "a".repeat(12) })).toEqual({
      next: "New password must differ from the current one.",
    });
    expect(validatePasswordChange({ current: "x", next: "b".repeat(12), confirm: "c".repeat(12) })).toEqual({
      confirm: "Passwords don't match.",
    });
    expect(validatePasswordChange({ current: "x", next: "b".repeat(12), confirm: "b".repeat(12) })).toEqual({});
  });
  test("project", () => {
    expect(validateProject("", "")).toMatchObject({ name: "Name is required." });
    expect(validateProject("x".repeat(121), "ok")).toEqual({ name: "Name must be at most 120 characters." });
    expect(validateProject("Billing", "-bad")).toHaveProperty("slug");
    expect(validateProject("Billing", "billing-api")).toEqual({});
  });
});

describe("tokenPrefix", () => {
  test("adds hush_ only when missing", () => {
    expect(tokenPrefix({ displayPrefix: "ab12cd" })).toBe("hush_ab12cd…");
    expect(tokenPrefix({ displayPrefix: "hush_ab12cd" })).toBe("hush_ab12cd…");
  });
});
