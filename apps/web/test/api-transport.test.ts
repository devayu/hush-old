import { afterAll, describe, expect, test } from "bun:test";
import net from "node:net";
import { apiTransport } from "../lib/api-transport";
import { checkApiHealth } from "../lib/health";

const seen: string[] = [];
const api = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(req) {
    seen.push(`${req.method} ${new URL(req.url).pathname} ${await req.text()}`);
    if (new URL(req.url).pathname === "/away") return new Response(null, { status: 302, headers: { location: "/x" } });
    if (new URL(req.url).pathname === "/empty") return new Response(null, { status: 204 });
    if (new URL(req.url).pathname === "/slow") await Bun.sleep(3000);
    const headers = new Headers({ "content-type": "text/plain" });
    headers.append("set-cookie", "a=1");
    headers.append("set-cookie", "b=2");
    return new Response("hello", { headers });
  },
});

/** Passes traffic on, except on the first `silent` connections: those stay open and never answer again. */
let silent = 0;
let connections = 0;
const relay = net.createServer((client) => {
  const id = ++connections;
  const upstream = net.connect(api.port as number, "127.0.0.1");
  client.on("data", (d) => void (id <= silent || upstream.write(d)));
  upstream.on("data", (d) => void client.write(d));
  for (const s of [client, upstream]) {
    s.on("error", () => {});
    s.on("close", () => {
      client.destroy();
      upstream.destroy();
    });
  }
});
await new Promise<void>((r) => relay.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(relay.address() as net.AddressInfo).port}`;
afterAll(() => {
  relay.close();
  api.stop(true);
});

describe("calls to the API", () => {
  test("keep status, body, every cookie, and do not follow redirects", async () => {
    const res = await apiTransport(`${base}/ok`);
    expect([res.status, await res.text(), res.headers.getSetCookie()]).toEqual([200, "hello", ["a=1", "b=2"]]);
    expect((await apiTransport(`${base}/away`)).headers.get("location")).toBe("/x");
    expect((await apiTransport(`${base}/empty`)).status).toBe(204);
    await apiTransport(`${base}/write`, { method: "PUT", body: "ü" });
    expect(seen).toContain("PUT /write ü");
  });

  test("reads on connections that went silent are asked again on new ones", async () => {
    const read = () => apiTransport(`${base}/again`, { signal: AbortSignal.timeout(5000) });
    await Promise.all([read(), read(), read()]);
    silent = connections;
    const answers = await Promise.all([read(), read(), read()]);
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200]);
    expect(connections).toBeGreaterThan(silent);
  });

  test("a write is sent once and times out like fetch does", async () => {
    silent = Number.POSITIVE_INFINITY;
    const before = connections;
    const e = await apiTransport(`${base}/w`, { method: "POST", body: "x", signal: AbortSignal.timeout(300) }).catch(
      (x) => x,
    );
    silent = 0;
    expect((e as Error).name).toBe("TimeoutError");
    expect(connections - before).toBe(1);
  });

  test("an answer that is slow but comes is used", async () => {
    const res = await apiTransport(`${base}/slow`, { signal: AbortSignal.timeout(8000) });
    expect(await res.text()).toBe("hello");
  });

  test("a refused write fails at once", async () => {
    await expect(apiTransport("http://127.0.0.1:1/x", { method: "POST" })).rejects.toThrow();
  });
});

describe("while a new version of the API starts", () => {
  let asked: string[] = [];
  let gapUntil = 0;
  const host = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      asked.push(req.method);
      if (Date.now() < gapUntil) {
        // Seen at Railway: one error, then requests that stay without an answer, even once the API is back.
        if (asked.length > 1) await Bun.sleep(9_000);
        return Response.json({ status: "error", code: 502 }, { status: 502 });
      }
      const own = { "x-request-id": "1" };
      if (new URL(req.url).pathname === "/locked") return Response.json({ ok: false }, { status: 503, headers: own });
      return Response.json({ ok: true, version: "2" }, { headers: own });
    },
  });
  const url = `http://127.0.0.1:${host.port}`;
  const gap = (ms: number) => {
    asked = [];
    gapUntil = Date.now() + ms;
  };
  afterAll(() => host.stop(true));

  test("a read waits for it", async () => {
    gap(700);
    const res = await apiTransport(`${url}/x`, { signal: AbortSignal.timeout(5000) });
    expect(res.status).toBe(200);
    expect(asked.length).toBeGreaterThan(1);
  });

  test("a read gives up when its time is up", async () => {
    gap(60_000);
    const before = Date.now();
    await expect(apiTransport(`${url}/x`, { signal: AbortSignal.timeout(500) })).rejects.toThrow();
    expect(Date.now() - before).toBeLessThan(1500);
  });

  test("a write is not repeated: it may have arrived", async () => {
    gap(700);
    await expect(apiTransport(`${url}/x`, { method: "POST", signal: AbortSignal.timeout(5000) })).rejects.toThrow();
    expect(asked).toEqual(["POST"]);
  });

  test("an error from the API itself is passed on, not asked again", async () => {
    gap(0);
    const res = await apiTransport(`${url}/locked`, { signal: AbortSignal.timeout(5000) });
    expect(res.status).toBe(503);
    expect(asked).toEqual(["GET"]);
  });

  test("health stays ok over the gap and does not count the waiting as slowness", async () => {
    gap(700);
    const health = await checkApiHealth(url, 5000);
    expect(health.status).toBe("ok");
    expect(health.latencyMs).toBeLessThan(300);
    gap(60_000);
    expect((await checkApiHealth(url, 500)).status).toBe("down");
  });
});
