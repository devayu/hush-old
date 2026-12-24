const TURNSTILE = "https://challenges.cloudflare.com";
/** General Sans. Only font files: its stylesheet lives in `app/globals.css`, so nobody else can style this site. */
const FONTS = "https://cdn.fontshare.com";

/**
 * What a page may load and talk to. Scripts run only with this response's nonce, or when such a script loads them,
 * so an injected `<script>`, `onclick` or `javascript:` link does nothing, and no script can send data elsewhere.
 * Inline styles stay allowed: Radix and React set `style` attributes.
 */
export function contentSecurityPolicy(nonce: string, dev: boolean): string {
  return [
    "default-src 'self'",
    // React's development tools use eval.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    `font-src 'self' ${FONTS}`,
    `connect-src 'self'${dev ? " ws:" : ""}`,
    `frame-src ${TURNSTILE}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
