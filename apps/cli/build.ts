import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SITE_URL } from "@hush/shared";

/**
 * Builds the command people install: one readable file that runs on Node, plus the script that downloads and checks it.
 * Usage: bun apps/cli/build.ts <output directory>. HUSH_SITE_ORIGIN replaces the address it downloads from.
 */
const out = process.argv[2];
if (!out) throw new Error("usage: build.ts <output directory>");
const origin = process.env.HUSH_SITE_ORIGIN ?? SITE_URL;
if (!/^https?:\/\/[a-z0-9.:-]+$/.test(origin)) throw new Error("HUSH_SITE_ORIGIN must be an origin");

const built = await Bun.build({
  entrypoints: [join(import.meta.dir, "src/index.ts")],
  target: "node",
  format: "cjs",
  // A test build keeps the file-backed keychain that tests use instead of the real one.
  define: process.env.HUSH_TEST_BUILD ? {} : { HUSH_RELEASE: "true" },
});
if (!built.success || !built.outputs[0]) throw new AggregateError(built.logs, "build failed");
const code = `#!/usr/bin/env node\n${await built.outputs[0].text()}`;
if (/\bBun\.|@bun/.test(code)) throw new Error("the CLI must run on Node: found a Bun API");
const sum = new Bun.CryptoHasher("sha256").update(code).digest("hex");

mkdirSync(join(out, "cli"), { recursive: true });
writeFileSync(join(out, "cli/hush.cjs"), code, { mode: 0o755 });
const install = await Bun.file(join(import.meta.dir, "install.sh")).text();
writeFileSync(join(out, "install"), install.replaceAll("@@ORIGIN@@", origin).replaceAll("@@SHA256@@", sum));
console.log(`hush ${sum.slice(0, 12)} ${(code.length / 1024).toFixed(0)} KB for ${origin}`);
