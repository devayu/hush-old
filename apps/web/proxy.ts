import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";

/**
 * Next 16 proxy (formerly middleware). Only checks that a session cookie
 * exists; the API does every real check. Never redirects on `user_disabled`.
 */
export function proxy(request: NextRequest) {
  const signedIn = getSessionCookie(request, { cookiePrefix: "hush" });
  const url = request.nextUrl.clone();
  // `/` is the landing page for visitors and the first org for everyone else.
  if (url.pathname === "/") {
    if (!signedIn) return NextResponse.next();
    url.pathname = "/open";
    return NextResponse.rewrite(url);
  }
  if (signedIn) return NextResponse.next();
  const next = request.nextUrl.pathname + request.nextUrl.search;
  url.pathname = "/login";
  url.search = `?next=${encodeURIComponent(next)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [
    "/((?!login|api/auth|api/health|_next/static|_next/image|icon.svg|favicon.ico|apple-touch-icon.png|fonts/|email/|cli/|opengraph-image|(?:terms|privacy|security|install|agents|agents\\.md)$).*)",
  ],
};
