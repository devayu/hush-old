"use client";

import * as React from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** Controlled Tooltip state that only opens when the measured element is actually cut off. */
export function useTruncationTooltip<T extends HTMLElement>() {
  const ref = React.useRef<T>(null);
  const [open, setOpen] = React.useState(false);
  const onOpenChange = React.useCallback((next: boolean) => {
    const el = ref.current;
    setOpen(next && !!el && el.scrollWidth > el.clientWidth);
  }, []);
  return { ref, open, onOpenChange };
}

/** One-line truncated text; the full text shows in a Tooltip only when it is actually cut off. */
export function TruncatedText({
  text,
  className,
  ...props
}: { text: string } & Omit<React.HTMLAttributes<HTMLSpanElement>, "children">) {
  const { ref, open, onOpenChange } = useTruncationTooltip<HTMLSpanElement>();
  return (
    <Tooltip open={open} onOpenChange={onOpenChange}>
      <TooltipTrigger asChild>
        <span ref={ref} className={cn("block min-w-0 truncate", className)} {...props}>
          {text}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-96 break-words">{text}</TooltipContent>
    </Tooltip>
  );
}
