/** Carries `?next=` between login pages. Shared by server and client components. */
export function withNext(path: string, next: string): string {
  return next === "/" ? path : `${path}?next=${encodeURIComponent(next)}`;
}
