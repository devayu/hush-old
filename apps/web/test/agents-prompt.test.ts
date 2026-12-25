import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_API_URL } from "@hush/shared";
import { prompt, promptFor } from "../lib/agent-prompt";

test("every command the prompt names is one the CLI has", () => {
  const help = readFileSync(join(import.meta.dir, "../../cli/src/index.ts"), "utf8");
  const named = new Set([...prompt.matchAll(/`hush ([a-z]+)/g)].map((m) => m[1]));
  expect([...named].sort()).toEqual(["check", "get", "login", "ls", "pull", "run", "up", "whoami"]);
  for (const command of named) expect(help).toContain(`\n  hush ${command} `);
});

test("nobody is told to paste a token", () => {
  for (const line of prompt.split("\n").filter((l) => /token/i.test(l))) expect(line).toContain("Never ask me");
});

test("the dashboard adds only what it knows", () => {
  expect(promptFor({ apiUrl: DEFAULT_API_URL })).toBe(prompt);
  const filled = promptFor({ apiUrl: "https://api.example.com", project: "shop", env: "staging" });
  expect(filled.startsWith(prompt)).toBe(true);
  for (const part of ["`shop`", "hush init -p shop -e staging", "--api https://api.example.com"]) {
    expect(filled).toContain(part);
  }
  expect(promptFor({ apiUrl: DEFAULT_API_URL, project: "shop", env: "dev" })).not.toContain("where the steps say dev");
});
