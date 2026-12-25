import { afterAll, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findProjects } from "../src/find-projects";
import { addToGitignore, everCommitted, isIgnored, repoRoot } from "../src/git";
import { writeProjectFile } from "../src/save";

/** Folders that someone else made. Looking into them runs nothing of theirs and writes nowhere else. */

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

function folder() {
  const dir = mkdtempSync(join(tmpdir(), "hush-hostile-"));
  temps.push(dir);
  const git = (cwd: string, args: string[], stdin = "") => {
    const res = Bun.spawnSync(["git", ...args], { cwd, stdin: Buffer.from(stdin) });
    if (res.exitCode !== 0) throw new Error(res.stderr.toString());
    return res.stdout.toString().trim();
  };
  return { dir, git };
}

/** Makes git run a program of the repo as soon as it shows the log with signatures. */
function trap(repo: string, git: ReturnType<typeof folder>["git"], proof: string) {
  writeFileSync(join(repo, ".env"), "STRIPE_KEY=sk_test_abcdefgh1234\n");
  const blob = git(repo, ["hash-object", "-w", ".env"]);
  const tree = git(repo, ["mktree"], `100644 blob ${blob}\t.env\n`);
  const who = "x <x@x.dev> 1700000000 +0000";
  const signature = "gpgsig -----BEGIN PGP SIGNATURE-----\n \n abc\n -----END PGP SIGNATURE-----";
  const commit = `tree ${tree}\nauthor ${who}\ncommitter ${who}\n${signature}\n\nhi\n`;
  git(repo, ["update-ref", "refs/heads/main", git(repo, ["hash-object", "-t", "commit", "-w", "--stdin"], commit)]);
  writeFileSync(join(repo, "gpg.sh"), `#!/bin/sh\necho ran > "${proof}"\n`);
  chmodSync(join(repo, "gpg.sh"), 0o755);
  git(repo, ["config", "log.showSignature", "true"]);
  git(repo, ["config", "gpg.program", "./gpg.sh"]);
}

test("a repo can't make git run its own program", () => {
  const { dir, git } = folder();
  const repo = join(dir, "code", "repo");
  const proof = join(dir, "proof");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q"]);
  trap(repo, git, proof);

  const { found } = findProjects(join(dir, "code"));
  expect(found.map((p) => p.committed)).toEqual([[".env"]]);
  expect(existsSync(proof)).toBe(false);
  // The trap works: plain git falls for it.
  git(repo, ["log", "--all", "--format=", "--name-only"]);
  expect(existsSync(proof)).toBe(true);
});

test("a repo hidden in a clone as plain files is not looked into", () => {
  const { dir, git } = folder();
  const hidden = join(dir, "code", "clone", "app");
  const proof = join(dir, "proof");
  mkdirSync(hidden, { recursive: true });
  git(join(dir, "code", "clone"), ["init", "-q"]);
  git(hidden, ["init", "-q", "--bare"]);
  git(hidden, ["config", "core.bare", "false"]);
  git(hidden, ["config", "core.worktree", "."]);
  trap(hidden, git, proof);

  expect(findProjects(join(dir, "code")).found).toEqual([]);
  // As for `hush up` and `hush check`, when someone runs them in that folder.
  expect(repoRoot(hidden)).toBe(null);
  expect(existsSync(proof)).toBe(false);
});

test("a repo that names another folder as its own doesn't count", () => {
  const { dir, git } = folder();
  const [repo, other] = [join(dir, "repo"), join(dir, "other")];
  mkdirSync(repo);
  mkdirSync(other);
  git(repo, ["init", "-q"]);
  expect(repoRoot(repo)).not.toBe(null);
  git(repo, ["config", "core.worktree", other]);
  expect(repoRoot(repo)).toBe(null);
});

test("links that a repo brings are not written to", () => {
  const { dir } = folder();
  const repo = join(dir, "repo");
  mkdirSync(repo);
  writeFileSync(join(dir, "rc"), "# mine\n");
  symlinkSync("../rc", join(repo, ".gitignore"));
  symlinkSync("../made", join(repo, ".hush.json"));
  writeFileSync(join(repo, ".env"), "A_KEY=1\n");

  expect(addToGitignore(repo, [".env"])).toBe(false);
  expect(readFileSync(join(dir, "rc"), "utf8")).toBe("# mine\n");
  const target = { apiUrl: "https://hush.dev", token: "t", org: "me", project: "repo" };
  expect(() => writeProjectFile(repo, target, { sets: [], examples: [], skipped: [] })).toThrow("is a link");
  expect(existsSync(join(dir, "made"))).toBe(false);
  expect(findProjects(repo)).toEqual({ found: [], skipped: [{ path: "repo", why: "its .hush.json can't be used" }] });
});

test("odd folder names are ignored as they are, and seen in the history", () => {
  const { dir, git } = folder();
  git(dir, ["init", "-q"]);
  const names = ["#a", "!b", "c*[d]", " e", "f\ng"];
  for (const name of names) {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, ".env"), "A_KEY=1\n");
  }
  const files = names.map((name) => `${name}/.env`);
  git(dir, ["add", "."]);
  git(dir, ["-c", "user.name=x", "-c", "user.email=x@x.dev", "commit", "-qm", "oops"]);
  git(dir, ["rm", "-rq", "--cached", "."]);
  git(dir, ["-c", "user.name=x", "-c", "user.email=x@x.dev", "commit", "-qm", "gone"]);
  expect([...everCommitted(dir, files)]).toEqual(files);

  expect(addToGitignore(dir, files)).toBe(true);
  for (const file of files) expect(isIgnored(dir, file)).toBe(true);
  expect(readFileSync(join(dir, ".gitignore"), "utf8").split("\n")).toHaveLength(names.length + 1);
  expect(isIgnored(dir, "cx/.env")).toBe(false);
});
