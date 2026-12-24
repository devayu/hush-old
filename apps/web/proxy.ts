import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";
import { contentSecurityPolicy } from "./lib/csp";

/** Open without a session. Everything else under a page address needs one. */
const PUBLIC = /^\/(?:login(?:\/.*)?|terms|privacy|security|install|agents|agents\.md)$/;

/**
 * Next 16 proxy (formerly middleware). Gives every page its script policy, and checks that a session cookie
 * exists; the API does every real check. Never redirects on `user_disabled`.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  const csp = contentSecurityPolicy(nonce, process.env.NODE_ENV === "development");
  // Next reads the nonce from the policy on the request and puts it on its own scripts; `app/layout.tsx` reads x-nonce.
  const headers = new Headers(request.headers);
  headers.set("content-security-policy", csp);
  headers.set("x-nonce", nonce);
  const response = route(request, headers);
  response.headers.set("content-security-policy", csp);
  return response;
}

function route(request: NextRequest, headers: Headers): NextResponse {
  const next = () => NextResponse.next({ request: { headers } });
  const url = request.nextUrl.clone();
  if (PUBLIC.test(url.pathname)) return next();
  const signedIn = getSessionCookie(request, { cookiePrefix: "hush" });
  // `/` is the landing page for visitors and the first org for everyone else.
  if (url.pathname === "/") {
    if (!signedIn) return next();
    url.pathname = "/open";
    return NextResponse.rewrite(url, { request: { headers } });
  }
  if (signedIn) return next();
  const back = request.nextUrl.pathname + request.nextUrl.search;
  url.pathname = "/login";
  url.search = `?next=${encodeURIComponent(back)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [
    "/((?!api/auth|api/health|_next/static|_next/image|icon.svg|favicon.ico|apple-touch-icon.png|fonts/|email/|cli/|opengraph-image).*)",
  ],
};
