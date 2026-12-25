/** Pages that open without a session, besides `/`. Everything else under a page address needs one. */
const PUBLIC = /^\/(?:login(?:\/.*)?|terms|privacy|security|send|install|agents|agents\.md)$/;

export const isPublicPage = (path: string): boolean => PUBLIC.test(path);

/**
 * The address to count a visit under, or null to not count it. Dashboard addresses hold org, project and environment
 * names, and `?next=` on the sign-in page holds one of them, so only public pages count and only campaign tags stay. `/send` has a secret in its address.
 */
export function visitUrl(address: string): string | null {
  const url = new URL(address);
  if ((url.pathname !== "/" && !isPublicPage(url.pathname)) || url.pathname === "/send") return null;
  for (const name of [...url.searchParams.keys()]) if (!name.startsWith("utm_")) url.searchParams.delete(name);
  url.hash = "";
  return url.href;
}
