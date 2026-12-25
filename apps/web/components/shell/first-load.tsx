"use client";

import { type ReactNode, Suspense, useState } from "react";

/**
 * Streams a skeleton while a slow first page loads. Only the first: later pages arrive in a transition, and React
 * keeps what is on screen until they are ready.
 *
 * A fast page gets no boundary at all, so it is painted once and its redirects and 404s keep their status codes.
 * The choice holds as long as the document does. Changing it on a refresh would mount the whole page again.
 */
export function FirstLoad({ slow, fallback, children }: { slow: boolean; fallback: ReactNode; children: ReactNode }) {
  const [streams] = useState(slow);
  return streams ? <Suspense fallback={fallback}>{children}</Suspense> : children;
}
