"use client";

import { useEffect, useRef, useState } from "react";

/** As long as `q-arrived` in app/motion.css. */
const MARKED_MS = 1600;

/**
 * The ids that joined the list just now, so their rows can be marked for a moment: a saved key lands somewhere in the
 * alphabet, not where it was typed. Pass the whole list, not the filtered one, or typing in a filter marks rows.
 */
export function useArrivals(ids: readonly string[]): ReadonlySet<string> {
  const known = useRef<readonly string[]>(ids);
  const [arrived, setArrived] = useState<ReadonlySet<string>>(() => new Set());
  const list = ids.join("\n");

  useEffect(() => {
    const now = list ? list.split("\n") : [];
    const before = new Set(known.current);
    known.current = now;
    const added = now.filter((id) => !before.has(id));
    if (added.length > 0) setArrived(new Set(added));
  }, [list]);

  useEffect(() => {
    if (arrived.size === 0) return;
    const timer = setTimeout(() => setArrived(new Set()), MARKED_MS);
    return () => clearTimeout(timer);
  }, [arrived]);

  return arrived;
}
