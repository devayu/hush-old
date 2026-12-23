import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prompt } from "../app/(marketing)/agents/prompt";

test("the command that lists .env names never prints a value", async () => {
  const command = prompt.split("\n").find((line) => line.trim().startsWith("sed "));
  if (!command) throw new Error("no sed command in the prompt");
  const cwd = mkdtempSync(join(tmpdir(), "hush-prompt-"));
  writeFileSync(
    join(cwd, ".env"),
    '# OLD=canary1\nA_KEY=canary2\nexport B="canary3=x"\n PEM="-----BEGIN\ncanary4abc==\n-----END"\nEMPTY=\n',
  );
  const out = await new Response(Bun.spawn(["sh", "-c", command.trim()], { cwd }).stdout).text();
  expect(out).toBe("A_KEY\nB\nPEM\nEMPTY\n");
});
