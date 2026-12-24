import { describe, expect, test } from "bun:test";
import {
  createProjectSchema,
  isValidSecretKey,
  isValidSecretValue,
  isValidSlug,
  LIMITS,
  RESERVED_PROJECT_SLUGS,
  SECRET_KEY_RE,
  SLUG_RE,
  secretKeySchema,
  secretValueSchema,
  slugFromVercelName,
  slugSchema,
} from "../src";

describe("names validation (B3)", () => {
  const validKeys = [
    "A",
    "_",
    "DATABASE_URL",
    "_PRIVATE_1",
    "API_KEY_V2",
    "HUSH", // no trailing underscore, so not HUSH_*
    "MY_HUSH_VAR", // prefix only is reserved
    "A".repeat(256),
  ];

  const invalidKeys = [
    ["empty", ""],
    ["lowercase", "database_url"],
    ["mixed case", "Api_Key"],
    ["starts with digit", "1_KEY"],
    ["hyphen", "API-KEY"],
    ["dot", "API.KEY"],
    ["space", "API KEY"],
    ["too long (257)", "A".repeat(257)],
    ["reserved prefix bare", "HUSH_"],
    ["reserved prefix token", "HUSH_TOKEN"],
    ["reserved prefix api url", "HUSH_API_URL"],
    ["reserved prefix arbitrary", "HUSH_CUSTOM"],
  ] as const;

  test.each(validKeys)("accepts valid secret key %p", (key) => {
    expect(SECRET_KEY_RE.test(key)).toBe(true);
    expect(isValidSecretKey(key)).toBe(true);
    expect(secretKeySchema.safeParse(key).success).toBe(true);
  });

  test.each(invalidKeys)("rejects invalid secret key (%s)", (_label, key) => {
    expect(isValidSecretKey(key)).toBe(false);
    expect(secretKeySchema.safeParse(key).success).toBe(false);
  });

  test("HUSH_ prefix is rejected even though it matches SECRET_KEY_RE", () => {
    expect(SECRET_KEY_RE.test("HUSH_TOKEN")).toBe(true);
    expect(isValidSecretKey("HUSH_TOKEN")).toBe(false);
    const parsed = secretKeySchema.safeParse("HUSH_TOKEN");
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toContain("HUSH_");
    }
  });

  const validSlugs = ["a", "0", "dev", "staging", "prod", "my-app", "app-123-v2", "a".repeat(63)];
  const invalidSlugs = [
    ["empty", ""],
    ["leading dash", "-app"],
    ["uppercase", "My-App"],
    ["underscore", "my_app"],
    ["space", "my app"],
    ["dot", "my.app"],
    ["slash", "my/app"],
    ["too long (64)", "a".repeat(64)],
  ] as const;

  test.each(validSlugs)("accepts valid slug %p", (slug) => {
    expect(SLUG_RE.test(slug)).toBe(true);
    expect(isValidSlug(slug)).toBe(true);
    expect(slugSchema.safeParse(slug).success).toBe(true);
  });

  test.each(invalidSlugs)("rejects invalid slug (%s)", (_label, slug) => {
    expect(SLUG_RE.test(slug)).toBe(false);
    expect(isValidSlug(slug)).toBe(false);
    expect(slugSchema.safeParse(slug).success).toBe(false);
  });

  test("a project cannot take the address of one of hush's own pages", () => {
    for (const slug of RESERVED_PROJECT_SLUGS) {
      expect(createProjectSchema.safeParse({ slug, name: "x" }).success).toBe(false);
    }
    expect(slugFromVercelName("My_Shop.v2")).toBe("my-shop-v2");
    expect(slugFromVercelName("._-")).toBe("");
  });

  test("secret value enforces 64 KiB UTF-8 byte limit", () => {
    expect(isValidSecretValue("")).toBe(true);
    expect(isValidSecretValue("line1\nline2")).toBe(true);
    expect(isValidSecretValue("x".repeat(LIMITS.valueMaxBytes))).toBe(true);
    expect(isValidSecretValue("x".repeat(LIMITS.valueMaxBytes + 1))).toBe(false);
    expect(secretValueSchema.safeParse("x".repeat(LIMITS.valueMaxBytes + 1)).success).toBe(false);

    // 4-byte UTF-8 character: 16384 chars = 65536 bytes (ok), 16385 chars = 65540 bytes (rejected)
    const emoji = "🔑";
    expect(isValidSecretValue(emoji.repeat(16_384))).toBe(true);
    expect(isValidSecretValue(emoji.repeat(16_385))).toBe(false);
    expect(secretValueSchema.safeParse(emoji.repeat(16_385)).success).toBe(false);
  });
});
