import { afterAll, describe, expect, test } from "bun:test";
import net from "node:net";
import { apiTransport } from "../lib/api-transport";

const seen: string[] = [];
const api = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(req) {
    seen.push(`${req.method} ${new URL(req.url).pathname} ${await req.text()}`);
    if (new URL(req.url).pathname === "/away") return new Response(null, { status: 302, headers: { location: "/x" } });
    if (new URL(req.url).pathname === "/empty") return new Response(null, { status: 204 });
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

  test("a refused connection fails at once", async () => {
    expect(apiTransport("http://127.0.0.1:1/x")).rejects.toThrow();
  });
});
