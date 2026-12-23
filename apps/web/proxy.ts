import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";

/**
 * Next 16 proxy (formerly middleware). Only checks that a session cookie
 * exists; the API does every real check. Never redirects on `user_disabled`.
 */
export function proxy(request: NextRequest) {
  if (getSessionCookie(request, { cookiePrefix: "hush" })) return NextResponse.next();
  const url = request.nextUrl.clone();
  const next = request.nextUrl.pathname + request.nextUrl.search;
  url.pathname = "/login";
  url.search = next && next !== "/" ? `?next=${encodeURIComponent(next)}` : "";
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!login|api/auth|api/health|_next/static|_next/image|icon.svg|favicon.ico|fonts/|email/).*)"],
};
