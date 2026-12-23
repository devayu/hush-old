import { afterEach, describe, expect, test } from "bun:test";
import { withNext } from "../app/login/with-next";
import { githubErrorMessage, postAuth } from "../lib/auth-request";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

let sent: { url: string; init?: RequestInit } | undefined;
function reply(make: () => Response) {
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    sent = { url, init };
    return make();
  }) as unknown as typeof fetch;
}

describe("postAuth", () => {
  test("posts JSON to this origin and returns the body", async () => {
    reply(() => Response.json({ twoFactorRedirect: true }));
    const res = await postAuth("/sign-in/email", { email: "a@x.dev" });
    expect(res).toEqual({ ok: true, data: { twoFactorRedirect: true } });
    expect(sent?.url).toBe("/api/auth/sign-in/email");
    expect(sent?.init).toMatchObject({ method: "POST", body: '{"email":"a@x.dev"}', cache: "no-store" });
  });

  test("reads both error shapes", async () => {
    reply(() => Response.json({ code: "INVALID_CODE" }, { status: 401 }));
    expect(await postAuth("/x", {})).toEqual({ ok: false, error: { status: 401, code: "INVALID_CODE" } });
    reply(() => Response.json({ error: { code: "invalid_code" } }, { status: 403 }));
    expect(await postAuth("/x", {})).toEqual({ ok: false, error: { status: 403, code: "invalid_code" } });
  });

  test("429 takes the wait from the body, then the header, then 60 s", async () => {
    const wait = async () => {
      const res = await postAuth("/x", {});
      return res.ok ? null : [res.error.code, res.error.retryAfterSeconds];
    };
    reply(() => Response.json({ error: { code: "rate_limited", retryAfterSeconds: 12 } }, { status: 429 }));
    expect(await wait()).toEqual(["rate_limited", 12]);
    reply(() => new Response("{}", { status: 429, headers: { "retry-after": "30" } }));
    expect(await wait()).toEqual(["rate_limited", 30]);
    reply(() => new Response("slow down", { status: 429 }));
    expect(await wait()).toEqual(["rate_limited", 60]);
  });

  test("tells an unreachable API from a locked one", async () => {
    const code = async () => {
      const res = await postAuth("/x", {});
      return res.ok ? null : res.error.code;
    };
    reply(() => {
      throw new TypeError("failed to fetch");
    });
    expect(await code()).toBe("api_unreachable");
    reply(() => new Response("<html>", { status: 502 }));
    expect(await code()).toBe("api_unreachable");
    reply(() => Response.json({ error: { code: "kek_unavailable" } }, { status: 503 }));
    expect(await code()).toBe("kek_unavailable");
  });
});

test("an unknown GitHub error never reaches the page as text", () => {
  expect(githubErrorMessage("<script>")).toBe("GitHub didn't finish. Try again.");
  expect(githubErrorMessage("access_denied")).toContain("cancelled");
});

test("withNext drops the default and encodes the rest", () => {
  expect(withNext("/login", "/")).toBe("/login");
  expect(withNext("/login/code", "/a?b=1")).toBe("/login/code?next=%2Fa%3Fb%3D1");
});
