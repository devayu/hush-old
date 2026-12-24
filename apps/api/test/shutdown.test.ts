import { afterAll, beforeEach, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "hush-stop-"));
const key = () => randomBytes(32).toString("base64");
const env = {
  PATH: process.env.PATH ?? "",
  HUSH_DB_PATH: join(dir, "hush.db"),
  HUSH_MASTER_KEYS: `test:${key()}`,
  HUSH_PROXY_SECRET: key(),
  BETTER_AUTH_SECRET: key(),
  HUSH_UI_ORIGIN: "http://localhost:3000",
};
let api: ReturnType<typeof start>["api"];
let port: number;

function start() {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const free = probe.port as number;
  probe.stop(true);
  const api = Bun.spawn(["bun", join(import.meta.dir, "../src/index.ts")], {
    cwd: dir,
    env: { ...env, PORT: String(free) },
    stdout: "ignore",
    stderr: "inherit",
  });
  return { api, port: free };
}

beforeEach(async () => {
  ({ api, port } = start());
  while (!(await fetch(`http://127.0.0.1:${port}/healthz`).catch(() => null))) await Bun.sleep(30);
});
afterAll(() => {
  api.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
});

test("a request that is running when a new version is deployed still gets its answer", async () => {
  const body = JSON.stringify({ email: "a@b.dev", password: "password-password" });
  const socket = connect(port, "127.0.0.1");
  let answer = "";
  socket.on("data", (d) => {
    answer += d;
  });
  await once(socket, "connect");
  socket.write(
    `POST /api/auth/sign-in/email HTTP/1.1\r\nhost: x\r\ncontent-type: application/json\r\norigin: ${env.HUSH_UI_ORIGIN}\r\nx-hush-proxy-secret: ${env.HUSH_PROXY_SECRET}\r\ncontent-length: ${body.length}\r\n\r\n${body.slice(0, 9)}`,
  );
  await Bun.sleep(200);
  api.kill("SIGTERM");
  await Bun.sleep(300);
  expect(api.exitCode).toBeNull();
  expect(await fetch(`http://127.0.0.1:${port}/healthz`).catch(() => "refused")).toBe("refused");
  socket.write(body.slice(9));
  await once(socket, "close");
  expect(answer).toStartWith("HTTP/1.1 401");
  expect(await api.exited).toBe(0);
});

test("with nothing running it leaves at once, even when a connection is still open", async () => {
  const idle = connect(port, "127.0.0.1");
  idle.on("error", () => {});
  await once(idle, "connect");
  const before = performance.now();
  api.kill("SIGTERM");
  expect(await api.exited).toBe(0);
  expect(performance.now() - before).toBeLessThan(1_000);
});
