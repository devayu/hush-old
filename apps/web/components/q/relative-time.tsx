"use client";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatTimestamp, relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Above the link that covers a card, below sticky headers. `<time>` with a relative caption and the full timestamp (plus optional extra lines) in a Tooltip.
 */
export function RelativeTime({ iso, extra, className }: { iso: string; extra?: string; className?: string }) {
  const full = formatTimestamp(iso);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <time
          dateTime={iso}
          className={cn("relative z-1 type-caption tabular-nums text-foreground-3", className)}
          suppressHydrationWarning
        >
          {relativeTime(iso)}
        </time>
      </TooltipTrigger>
      <TooltipContent>
        <span suppressHydrationWarning className="tabular-nums">
          {full}
        </span>
        {extra ? <span className="block type-mono-sm text-foreground-2">{extra}</span> : null}
      </TooltipContent>
    </Tooltip>
  );
}
