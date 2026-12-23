"use client";

import * as React from "react";

/** Counts down a rate limit. `start(seconds)` begins it, `active` turns false when it runs out. */
export function useRetryAfter() {
  const [limit, setLimit] = React.useState<{ until: number; seconds: number } | null>(null);
  const [now, setNow] = React.useState(0);
  React.useEffect(() => {
    if (!limit) return;
    const t = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= limit.until) setLimit(null);
    }, 1000);
    return () => clearInterval(t);
  }, [limit]);
  const start = React.useCallback((seconds: number) => {
    setNow(Date.now());
    setLimit({ until: Date.now() + seconds * 1000, seconds });
  }, []);
  const remaining = limit ? Math.max(1, Math.ceil((limit.until - now) / 1000)) : 0;
  return { active: limit !== null, remaining, announced: limit?.seconds ?? 0, start };
}

function wait(seconds: number): string {
  if (seconds > 90) return `${Math.ceil(seconds / 60)} minutes`;
  return seconds === 1 ? "1 second" : `${seconds} seconds`;
}

/** Ticks for sighted users, announces once for screen readers. Wrap in `role="alert"`. */
export function RetryAfterMessage({ remaining, announced }: { remaining: number; announced: number }) {
  return (
    <>
      <span aria-hidden="true" className="tabular-nums">
        Too many attempts. Try again in {wait(remaining)}.
      </span>
      <span className="sr-only">Too many attempts. Try again in {wait(announced)}.</span>
    </>
  );
}
