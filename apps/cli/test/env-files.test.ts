import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { builtFromOthers, choose, readEnvFolder } from "../src/env-files";
import { slugify, suggestName } from "../src/project-name";

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

function folder(files: Record<string, string>, name = "app") {
  const top = mkdtempSync(join(tmpdir(), "hush-env-"));
  temps.push(top);
  const dir = join(top, name);
  mkdirSync(dir);
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  return dir;
}

test("puts each file in its environment, and the more specific file wins", () => {
  const { sets, skipped } = readEnvFolder(
    folder({
      ".env": "A=base\nB=same\n",
      ".env.local": "A=mine\nB=same\nC=3\n",
      ".env.production": "A=live\n",
      ".env.staging": "A=test\n",
      ".env.test": "A=no\n",
      ".envrc": "export A=no\n",
    }),
  );
  expect(sets.map((s) => [s.env, s.files.map((f) => f.name), Object.fromEntries(s.values)])).toEqual([
    ["dev", [".env", ".env.local"], { A: "mine", B: "same", C: "3" }],
    ["staging", [".env.staging"], { A: "test" }],
    ["prod", [".env.production"], { A: "live" }],
  ]);
  expect(skipped).toEqual([{ name: ".env.test", why: "no environment has that name" }]);
  const [dev] = sets;
  if (!dev) throw new Error("no dev");
  expect(dev.conflicts).toEqual([{ key: "A", files: [".env", ".env.local"] }]);
  choose(dev, ["A"], ".env");
  expect(dev.values.get("A")).toBe("base");
});

test("takes only the names from example files", () => {
  const { sets, examples } = readEnvFolder(folder({ ".env.example": "API_KEY=your-key\nnot-a-name=1\nURL=\n" }));
  expect(sets).toEqual([]);
  expect(examples).toEqual(["API_KEY", "URL"]);
});

test("reads odd quoting the way apps do", () => {
  const text =
    '\uFEFFexport A = "two\\nlines" # note\nB=\'$literal \\n\'\nC=`it\'s "both"`\nD=a#b\nE=x # note\nF="one\ntwo"\r\nG==pad=\n';
  const [dev] = readEnvFolder(folder({ ".env": text })).sets;
  expect(Object.fromEntries(dev?.values ?? [])).toEqual({
    A: "two\nlines",
    B: "$literal \\n",
    C: `it's "both"`,
    D: "a#b",
    E: "x",
    F: "one\ntwo",
    G: "=pad=",
  });
});

test("leaves out what hush can't keep, and never repeats a piece of a value", () => {
  const text = `EMPTY=\nlower=1\nHUSH_TOKEN=x\nVERCEL_OIDC_TOKEN=x\nLOCKED=encrypted:abc\nPEM=-----BEGIN KEY-----\nMIIsecretpart==\nBIG=${"x".repeat(70_000)}\nTWICE=1\nTWICE=\n`;
  const [dev] = readEnvFolder(folder({ ".env": text })).sets;
  const [file] = dev?.files ?? [];
  expect(file?.values.size).toBe(0);
  expect(file?.leftOut.map((l) => l.what)).toEqual([
    "EMPTY",
    "line 2",
    "line 3",
    "VERCEL_OIDC_TOKEN",
    "LOCKED",
    "PEM",
    "line 7",
    "BIG",
    "TWICE",
  ]);
  expect(JSON.stringify(file?.leftOut)).not.toContain("secretpart");
});

test("does not follow a link out of the folder, or read what isn't text", () => {
  const dir = folder({ ".env.production": "A=\0", ".env.staging": "x".repeat(1_048_577), "real.txt": "IN=1" });
  writeFileSync(join(dir, "../outside"), "OUTSIDE=1");
  symlinkSync("../outside", join(dir, ".env"));
  symlinkSync("real.txt", join(dir, ".env.local"));
  mkdirSync(join(dir, ".env.d"));
  const { sets, skipped } = readEnvFolder(dir);
  expect(sets.map((s) => Object.fromEntries(s.values))).toEqual([{ IN: "1" }]);
  expect(skipped.map((s) => s.name)).toEqual([".env", ".env.production", ".env.staging"]);
});

test("notices values that are built from other keys", () => {
  const [dev] = readEnvFolder(folder({ ".env": "HOST=db\nURL=postgres://$HOST/a\nPASS=pa$WORD\n" })).sets;
  if (!dev) throw new Error("no dev");
  expect(builtFromOthers(dev)).toEqual(["URL"]);
});

test("names the project after the remote, package.json or the folder", () => {
  const git = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", ...args], { cwd });
  expect(suggestName(folder({}, "My Shop!"))).toBe("my-shop");
  expect(suggestName(folder({ "package.json": '{"name":"@acme/Web_Shop"}' }))).toBe("web-shop");
  expect(suggestName(folder({ "package.json": "not json" }, "tokens"))).toBe("tokens-app");
  const dir = folder({ "package.json": '{"name":"other"}' });
  git(dir, "init", "-q");
  expect(suggestName(dir)).toBe("other");
  git(dir, "remote", "add", "origin", "git@github.com:me/client-site.git");
  expect(suggestName(dir)).toBe("client-site");
  mkdirSync(join(dir, "apps/web"), { recursive: true });
  expect(suggestName(join(dir, "apps/web"))).toBe("client-site-web");
  expect(slugify("Ünï — ")).toBe("n");
  expect(slugify("日本")).toBe("");
});
