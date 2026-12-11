import { afterAll, describe, expect, test } from "bun:test";
import { forwardAuth } from "../lib/auth-proxy";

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

describe("forwardAuth (C2 item 1)", () => {
  test("preserves Retry-After, X-Retry-After, every Set-Cookie, location, status and body; sets Cache-Control: no-store", async () => {
    const apiUrl = serve(() => {
      const headers = new Headers({
        "content-type": "application/json",
        location: "http://localhost:3000/after",
        "retry-after": "42",
        "x-retry-after": "42",
        "cache-control": "public, max-age=3600",
      });
      headers.append("set-cookie", "quickie.session_token=tok1; Path=/; HttpOnly; SameSite=Lax");
      headers.append("set-cookie", "quickie.csrf=csrf2; Path=/; HttpOnly; SameSite=Lax");
      return new Response(JSON.stringify({ ok: false }), { status: 429, headers });
    });

    const req = new Request("http://localhost:3000/api/auth/sign-in/email?foo=bar", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
      },
      body: JSON.stringify({ email: "a@b.dev", password: "pw" }),
    });

    const res = await forwardAuth(req, { apiUrl, proxySecret: "real-secret", fetch });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
    expect(res.headers.get("x-retry-after")).toBe("42");
    expect(res.headers.get("location")).toBe("http://localhost:3000/after");
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.getSetCookie()).toEqual([
      "quickie.session_token=tok1; Path=/; HttpOnly; SameSite=Lax",
      "quickie.csrf=csrf2; Path=/; HttpOnly; SameSite=Lax",
    ]);
    expect(await res.json()).toEqual({ ok: false });
  });

  test("drops incoming x-quickie-* headers, adds proxy secret and first X-Forwarded-For client IP, forwards allowed headers and body", async () => {
    let seenUrl = "";
    let seenMethod = "";
    let seenBody = "";
    const seenHeaders: Record<string, string | null> = {};

    const apiUrl = serve(async (req) => {
      seenUrl = req.url;
      seenMethod = req.method;
      seenBody = await req.text();
      for (const name of [
        "x-quickie-proxy-secret",
        "x-quickie-client-ip",
        "x-quickie-extra",
        "cookie",
        "origin",
        "content-type",
        "user-agent",
        "accept",
        "x-unlisted-header",
      ]) {
        seenHeaders[name] = req.headers.get(name);
      }
      return Response.json({ ok: true });
    });

    const req = new Request("http://localhost:3000/api/auth/sign-in/email?next=%2F", {
      method: "POST",
      headers: {
        cookie: "quickie.session_token=abc",
        origin: "http://localhost:3000",
        "content-type": "application/json",
        "user-agent": "test-browser/1.0",
        accept: "application/json",
        "x-forwarded-for": "203.0.113.5, 198.51.100.1",
        "x-quickie-proxy-secret": "spoofed-secret",
        "x-quickie-client-ip": "6.6.6.6",
        "x-quickie-extra": "evil",
        "x-unlisted-header": "should-drop",
      },
      body: JSON.stringify({ email: "me@x.dev" }),
    });

    const res = await forwardAuth(req, { apiUrl, proxySecret: "real-secret", fetch });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");

    expect(seenMethod).toBe("POST");
    expect(seenUrl).toBe(`${apiUrl}/api/auth/sign-in/email?next=%2F`);
    expect(seenBody).toBe('{"email":"me@x.dev"}');
    expect(seenHeaders["x-quickie-proxy-secret"]).toBe("real-secret");
    expect(seenHeaders["x-quickie-client-ip"]).toBe("203.0.113.5");
    expect(seenHeaders["x-quickie-extra"]).toBeNull();
    expect(seenHeaders["x-unlisted-header"]).toBeNull();
    expect(seenHeaders.cookie).toBe("quickie.session_token=abc");
    expect(seenHeaders.origin).toBe("http://localhost:3000");
    expect(seenHeaders["content-type"]).toBe("application/json");
    expect(seenHeaders["user-agent"]).toBe("test-browser/1.0");
    expect(seenHeaders.accept).toBe("application/json");
  });

  test("does not follow redirects (redirect: manual) and returns 503 api_unreachable when upstream fails", async () => {
    const apiUrl = serve(
      () =>
        new Response(null, {
          status: 302,
          headers: { location: "http://localhost:3000/callback", "set-cookie": "quickie.s=1; Path=/" },
        }),
    );

    const redir = await forwardAuth(new Request("http://localhost:3000/api/auth/callback"), {
      apiUrl,
      proxySecret: "s",
      fetch,
    });
    expect(redir.status).toBe(302);
    expect(redir.headers.get("location")).toBe("http://localhost:3000/callback");
    expect(redir.headers.get("cache-control")).toBe("no-store");
    expect(redir.headers.getSetCookie()).toEqual(["quickie.s=1; Path=/"]);

    const down = await forwardAuth(new Request("http://localhost:3000/api/auth/get-session"), {
      apiUrl: "http://127.0.0.1:1",
      proxySecret: "s",
      fetch,
    });
    expect(down.status).toBe(503);
    expect(down.headers.get("cache-control")).toBe("no-store");
    expect(await down.json()).toEqual({
      error: { code: "api_unreachable", message: "The quickie API is not responding.", requestId: "" },
    });
  });
});
