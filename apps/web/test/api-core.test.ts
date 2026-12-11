import { afterAll, describe, expect, test } from "bun:test";
import { ApiError, createApiFetch } from "../lib/api-core";

type Handler = (req: Request) => Response | Promise<Response>;

const servers: ReturnType<typeof Bun.serve>[] = [];
function serve(handler: Handler): string {
  const s = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: handler });
  servers.push(s);
  return `http://127.0.0.1:${s.port}`;
}
afterAll(() => {
  for (const s of servers) s.stop(true);
});

function client(apiUrl: string, opts: { timeoutMs?: number; fetch?: typeof fetch } = {}) {
  return createApiFetch({
    apiUrl,
    proxySecret: "s3cret",
    fetch: opts.fetch ?? fetch,
    timeoutMs: opts.timeoutMs ?? 2000,
  });
}

async function caught(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  throw new Error("expected ApiError");
}

describe("createApiFetch", () => {
  test("connection refused -> api_unreachable 503", async () => {
    const e = await caught(client("http://127.0.0.1:1")("/v1/me"));
    expect(e.status).toBe(503);
    expect(e.code).toBe("api_unreachable");
  });

  test("timeout -> api_unreachable 503", async () => {
    const url = serve(() => new Promise<Response>(() => {}));
    const e = await caught(client(url, { timeoutMs: 50 })("/v1/me"));
    expect(e.status).toBe(503);
    expect(e.code).toBe("api_unreachable");
  });

  test("bare 502 (no JSON error body) -> api_unreachable", async () => {
    const url = serve(() => new Response("<html>Bad gateway</html>", { status: 502 }));
    const e = await caught(client(url)("/v1/me"));
    expect(e).toMatchObject({ status: 503, code: "api_unreachable" });
  });

  test("passes our error body through with code and requestId", async () => {
    const url = serve(() =>
      Response.json({ error: { code: "kek_unavailable", message: "locked", requestId: "req-1" } }, { status: 503 }),
    );
    const e = await caught(client(url)("/v1/me"));
    expect(e).toMatchObject({ status: 503, code: "kek_unavailable", requestId: "req-1", message: "locked" });

    const url401 = serve(() =>
      Response.json({ error: { code: "unauthenticated", message: "no", requestId: "req-2" } }, { status: 401 }),
    );
    expect(await caught(client(url401)("/v1/me"))).toMatchObject({ status: 401, code: "unauthenticated" });
  });

  test("429: retryAfterSeconds from the body, else from Retry-After", async () => {
    const fromBody = serve(() =>
      Response.json(
        { error: { code: "rate_limited", message: "slow", requestId: "r", retryAfterSeconds: 42 } },
        { status: 429, headers: { "retry-after": "7" } },
      ),
    );
    expect((await caught(client(fromBody)("/x"))).retryAfterSeconds).toBe(42);

    const fromHeader = serve(() =>
      Response.json(
        { error: { code: "rate_limited", message: "slow", requestId: "r" } },
        { status: 429, headers: { "retry-after": "7" } },
      ),
    );
    const e = await caught(client(fromHeader)("/x"));
    expect(e.code).toBe("rate_limited");
    expect(e.retryAfterSeconds).toBe(7);

    const bare = serve(() => new Response("slow down", { status: 429, headers: { "retry-after": "9" } }));
    expect(await caught(client(bare)("/x"))).toMatchObject({ code: "rate_limited", retryAfterSeconds: 9 });
  });

  test("always sends cache: no-store, the proxy secret, and JSON bodies", async () => {
    const seen: { init?: RequestInit; url?: string } = {};
    const spy = (async (url: string | URL | Request, init?: RequestInit) => {
      seen.url = String(url);
      seen.init = init;
      return Response.json({ ok: 1 });
    }) as typeof fetch;
    const out = await client("http://api.test", { fetch: spy })<{ ok: number }>("/v1/me", {
      method: "POST",
      body: { a: 1 },
      headers: { cookie: "quickie.session_token=x", "x-quickie-proxy-secret": "spoofed" },
    });
    expect(out).toEqual({ ok: 1 });
    expect(seen.url).toBe("http://api.test/v1/me");
    expect(seen.init?.cache).toBe("no-store");
    const h = seen.init?.headers as Record<string, string>;
    expect(h["x-quickie-proxy-secret"]).toBe("s3cret");
    expect(h.cookie).toBe("quickie.session_token=x");
    expect(h["content-type"]).toBe("application/json");
    expect(seen.init?.body).toBe('{"a":1}');
    expect(seen.init?.signal).toBeInstanceOf(AbortSignal);
  });
});
