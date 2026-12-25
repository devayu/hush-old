import { describe, expect, test } from "bun:test";
import type { MatrixKeyRow } from "@hush/shared";
import {
  CREATE_ONLY_VERSION,
  cellState,
  compactAge,
  copyPreview,
  fillResultMessage,
  filterKeys,
  importCounts,
  importPreview,
  isAlreadyExists,
  KEY_MESSAGES,
  keyNames,
  projectsUsing,
  sortMatrixRows,
  spokenAge,
  takenKeys,
  upperKey,
  VALUE_TOO_LARGE,
  validateKey,
  validateValue,
  valueLines,
} from "../lib/secrets";

const cell = {
  version: 1,
  updatedAt: "2026-12-01T00:00:00Z",
  updatedBy: { type: "user" as const, id: "u", name: "me" },
};
const row = (key: string, cells: MatrixKeyRow["cells"], missingIn: string[] = []): MatrixKeyRow => ({
  key,
  cells,
  missingIn,
});

describe("validateKey", () => {
  test("accepts valid keys", () => {
    expect(validateKey("STRIPE_KEY")).toBeUndefined();
    expect(validateKey("_X1")).toBeUndefined();
  });
  test("rejects pattern failures with one message", () => {
    for (const k of ["1ABC", "MY KEY", "KEY-1", "キー", "KEY🔑", "lower"]) {
      expect(validateKey(k)).toBe(KEY_MESSAGES.pattern);
    }
  });
  test("reserved prefix, length and empty", () => {
    expect(validateKey("HUSH_TOKEN")).toBe(KEY_MESSAGES.reserved);
    expect(validateKey("A".repeat(257))).toBe(KEY_MESSAGES.length);
    expect(validateKey("A".repeat(256))).toBeUndefined();
    expect(validateKey("")).toBe(KEY_MESSAGES.required);
  });
  test("upperKey uppercases ASCII only", () => {
    expect(upperKey("stripe_key")).toBe("STRIPE_KEY");
    expect(upperKey("ключ")).toBe("ключ");
  });
});

describe("validateValue", () => {
  test("64 KB by UTF-8 bytes", () => {
    expect(validateValue("a".repeat(65_536))).toBeUndefined();
    expect(validateValue("a".repeat(65_537))).toBe(VALUE_TOO_LARGE);
    expect(validateValue("é".repeat(32_769))).toBe(VALUE_TOO_LARGE);
  });
});

describe("matrix", () => {
  const rows = [
    row("B", { dev: cell, prod: cell }),
    row("A", { dev: cell, prod: null }, ["prod"]),
    row("C", { dev: cell }),
  ];
  test("missing first, then A-Z", () => {
    expect(sortMatrixRows(rows, "missing").map((r) => r.key)).toEqual(["A", "B", "C"]);
    const r2 = [row("A", { dev: cell }), row("Z", { dev: null }, ["dev"])];
    expect(sortMatrixRows(r2, "missing").map((r) => r.key)).toEqual(["Z", "A"]);
    expect(sortMatrixRows(r2, "az").map((r) => r.key)).toEqual(["A", "Z"]);
  });
  test("cell state: set, missing (null), no access (absent)", () => {
    expect(cellState(rows[0] as MatrixKeyRow, "dev")).toBe("set");
    expect(cellState(rows[1] as MatrixKeyRow, "prod")).toBe("missing");
    expect(cellState(rows[2] as MatrixKeyRow, "prod")).toBe("no-access");
  });
  test("ages", () => {
    const now = Date.parse("2026-12-03T00:00:00Z");
    expect(compactAge("2026-12-01T00:00:00Z", now)).toBe("2d");
    expect(compactAge("2026-12-02T23:59:30Z", now)).toBe("now");
    expect(spokenAge("2026-12-01T00:00:00Z", now)).toBe("2 days ago");
    expect(spokenAge("2026-12-02T23:00:00Z", now)).toBe("1 hour ago");
  });
});

describe("importPreview", () => {
  const existing = new Map([
    ["STRIPE_KEY", 3],
    ["DB_URL", 1],
  ]);
  const text = ["NEW_ONE=1", "STRIPE_KEY=sk", "1BAD=x", "DB_URL=postgres://", "NEW_ONE=2"].join("\n");

  test("counts, statuses, invalid lines, later duplicates win", () => {
    const p = importPreview(text, existing, false, "staging");
    expect(p.counts).toEqual({ new: 1, overwrite: 0, skipped: 2, invalid: 1 });
    expect(p.upsert).toEqual({ NEW_ONE: "2" });
    const bad = p.rows.find((r) => r.status === "invalid");
    expect(bad?.line).toBe(3);
    expect(bad?.error).toBe(KEY_MESSAGES.pattern);
    expect(importCounts(p.counts)).toBe("1 new · 2 skipped · 1 invalid");
  });

  test("overwrite turns skips into overwrites with the replaced version", () => {
    const p = importPreview(text, existing, true, "staging");
    expect(p.counts).toEqual({ new: 1, overwrite: 2, skipped: 0, invalid: 1 });
    expect(p.rows.find((r) => r.key === "STRIPE_KEY")?.version).toBe(3);
    expect(Object.keys(p.upsert).sort()).toEqual(["DB_URL", "NEW_ONE", "STRIPE_KEY"]);
  });

  test("over 500 keys blocks", () => {
    const big = Array.from({ length: 612 }, (_, i) => `K${i}=v`).join("\n");
    expect(importPreview(big, new Map(), false, "staging").blocker).toBe(
      "Import up to 500 keys at a time. This file has 612.",
    );
  });

  test("over the env limit blocks", () => {
    const many = new Map(Array.from({ length: 900 }, (_, i) => [`E${i}`, 1] as [string, number]));
    const file = Array.from({ length: 142 }, (_, i) => `N${i}=v`).join("\n");
    expect(importPreview(file, many, false, "staging").blocker).toBe(
      "staging can hold 1,000 secrets; this import would make 1,042.",
    );
  });
});

describe("create-only wiring", () => {
  test('CREATE_ONLY_VERSION becomes If-Match "0" the way apiFetch quotes it', () => {
    expect(`"${String(CREATE_ONLY_VERSION)}"`).toBe('"0"');
  });
  test("isAlreadyExists: PUT 412 and batch 409 only", () => {
    expect(isAlreadyExists({ status: 412, code: "precondition_failed" })).toBe(true);
    expect(isAlreadyExists({ status: 409, code: "conflict" })).toBe(true);
    expect(isAlreadyExists({ status: 400, code: "validation_failed" })).toBe(false);
    expect(isAlreadyExists({ status: 404, code: "not_found" })).toBe(false);
  });
  test("takenKeys reads upsert.* detail paths", () => {
    expect(
      takenKeys({
        details: [
          { path: "upsert.A", message: "" },
          { path: "delete", message: "" },
          { path: "upsert.B_2", message: "" },
        ],
      }),
    ).toEqual(["A", "B_2"]);
    expect(takenKeys({})).toEqual([]);
  });
  test("fill toast counts server-reported updates as updated, not added", () => {
    expect(fillResultMessage("staging", { created: ["A", "B"], updated: [] })).toBe("Added 2 secrets to staging.");
    expect(fillResultMessage("staging", { created: ["A"], updated: ["B"] })).toBe(
      "Added 1 and updated 1 secret in staging.",
    );
    expect(fillResultMessage("prod", { created: [], updated: ["B"] })).toBe("Updated 1 secret in prod.");
  });
});

test("an import leaves keys that come from a shared key alone, also when it overwrites", () => {
  const existing = new Map([
    ["OWN", 1],
    ["SHARED", 4],
  ]);
  const p = importPreview("OWN=a\nSHARED=b\nNEW=c", existing, true, "dev", new Map([["SHARED", {}]]));
  expect(p.upsert).toEqual({ OWN: "a", NEW: "c" });
  expect(p.rows.find((r) => r.key === "SHARED")).toMatchObject({ status: "skipped", linked: true });
});

test("a project that uses a shared key twice counts once", () => {
  const use = (project: string, env: string) => ({ project, env, key: "K", sharedEnv: "dev" });
  expect(projectsUsing([use("a", "dev"), use("a", "staging"), use("b", "dev")])).toEqual(["a", "b"]);
});

describe("copyPreview and helpers", () => {
  test("copies only new keys unless overwriting", () => {
    expect(copyPreview(["A", "B", "C"], ["B"], false)).toEqual({ copy: ["A", "C"], existing: ["B"] });
    expect(copyPreview(["A", "B"], ["B"], true)).toEqual({ copy: ["A", "B"], existing: ["B"] });
    // A linked key stays linked.
    expect(copyPreview(["A", "B"], ["B"], true, ["B"])).toEqual({ copy: ["A"], existing: ["B"] });
  });
  test("filterKeys is case-insensitive", () => {
    expect(filterKeys([{ key: "STRIPE_KEY" }, { key: "DB_URL" }], "stripe").map((k) => k.key)).toEqual(["STRIPE_KEY"]);
  });
  test("valueLines", () => {
    expect(valueLines("a\nb\nc\nd")).toEqual({ first: "a", more: 3 });
    expect(valueLines("one")).toEqual({ first: "one", more: 0 });
  });
});

describe("the keys to ask someone for", () => {
  test("can be typed or pasted in any shape, without their values", () => {
    expect(keyNames("stripe_key\nSENTRY_DSN, RESEND_KEY\n\nSTRIPE_KEY")).toEqual([
      "STRIPE_KEY",
      "SENTRY_DSN",
      "RESEND_KEY",
    ]);
    expect(keyNames("export A_KEY=secret one\r\nB_KEY = two")).toEqual(["A_KEY", "B_KEY"]);
    expect(keyNames(" \n , ")).toEqual([]);
  });
});
