import { describe, expect, test } from "bun:test";
import { createSealOpener, sealContext, sealValue } from "../src/seal";

const at = sealContext({ org: "me", project: "shop", env: "prod", key: "DATABASE_URL" });

describe("sealed reveal", () => {
  test("only the tab that asked can open it", async () => {
    const [mine, other] = [await createSealOpener(), await createSealOpener()];
    for (const value of ["", "x", "postgres://ü🔑\n", "\ufeffbom", "a".repeat(65_536)]) {
      const sealed = await sealValue(value, mine.publicKey, at);
      expect(await mine.open(sealed, at)).toBe(value);
      expect(other.open(sealed, at)).rejects.toThrow();
    }
  });

  test("a box for one secret does not open as another, and no byte can change", async () => {
    const box = await createSealOpener();
    const sealed = await sealValue("v", box.publicKey, at);
    expect(box.open(sealed, at.replace("prod", "dev"))).rejects.toThrow();
    const parts = sealed.split(".");
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i] as string;
      const changed = parts.with(i, (p[0] === "A" ? "B" : "A") + p.slice(1)).join(".");
      expect(box.open(changed, at)).rejects.toThrow();
    }
    expect(box.open(`${sealed}.x`, at)).rejects.toThrow();
  });

  test("a box for saving does not open as a reveal", async () => {
    const [reveal, save] = [await createSealOpener(), await createSealOpener("save")];
    expect(reveal.open(await sealValue("v", reveal.publicKey, at, "save"), at)).rejects.toThrow();
    expect(await save.open(await sealValue("v", save.publicKey, at, "save"), at)).toBe("v");
  });

  test("shows neither the value nor its exact length, and never repeats", async () => {
    const box = await createSealOpener();
    const [a, b, c] = await Promise.all(
      ["short", "short", "s".repeat(200)].map((v) => sealValue(v, box.publicKey, at)),
    );
    expect(a).not.toBe(b as string);
    expect(a?.length).toBe(c?.length as number);
  });

  test("refuses a key that is not a point on the curve", async () => {
    const zero = Buffer.from([4, ...new Uint8Array(64)]).toString("base64url");
    for (const bad of ["", "abc", "not base64!", zero]) expect(sealValue("v", bad, at)).rejects.toThrow();
  });
});
