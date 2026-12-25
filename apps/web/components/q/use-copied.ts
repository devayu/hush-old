"use client";

import * as React from "react";

/** The short "Copied" state of a copy button. Setting it to true turns it off again after `ms`. */
export function useCopied(ms = 1600) {
  const [copied, setCopied] = React.useState(false);
  React.useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), ms);
    return () => clearTimeout(timer);
  }, [copied, ms]);
  return [copied, setCopied] as const;
}
