const FORWARD_REQUEST_HEADERS = ["cookie", "origin", "content-type", "user-agent", "accept"] as const;
const COPY_RESPONSE_HEADERS = ["content-type", "location", "retry-after", "x-retry-after"] as const;

export type ForwardAuthDeps = { apiUrl: string; proxySecret: string; fetch: typeof fetch };

/**
 * Same-origin auth proxy (PLAN C2 item 1): forwards `/api/auth/*` to the API
 * with the proxy secret and the client IP, and copies back status, body,
 * selected headers and every Set-Cookie. Web Request/Response only.
 */
export async function forwardAuth(req: Request, deps: ForwardAuthDeps): Promise<Response> {
  const url = new URL(req.url);
  const rest = url.pathname.replace(/^\/api\/auth/, "");
  const target = `${deps.apiUrl}/api/auth${rest}${url.search}`;

  const headers = new Headers();
  for (const name of FORWARD_REQUEST_HEADERS) {
    const v = req.headers.get(name);
    if (v !== null) headers.set(name, v);
  }
  // Incoming x-quickie-* headers are never forwarded; only ours are set.
  headers.set("x-quickie-proxy-secret", deps.proxySecret);
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (ip) headers.set("x-quickie-client-ip", ip);

  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  let upstream: Response;
  try {
    upstream = await deps.fetch(target, {
      method: req.method,
      headers,
      body: hasBody ? await req.arrayBuffer() : undefined,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return Response.json(
      { error: { code: "api_unreachable", message: "The quickie API is not responding.", requestId: "" } },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  const out = new Headers({ "cache-control": "no-store" });
  for (const name of COPY_RESPONSE_HEADERS) {
    const v = upstream.headers.get(name);
    if (v !== null) out.set(name, v);
  }
  for (const c of upstream.headers.getSetCookie()) out.append("set-cookie", c);

  const body = upstream.status === 204 || upstream.status === 304 ? null : await upstream.arrayBuffer();
  return new Response(body, { status: upstream.status, headers: out });
}
