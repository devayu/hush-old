"use client";

import type { SharedSource } from "@hush/shared";
import { LinkIcon } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Beside a key that takes its value from a shared key. */
export function SharedMark({ name, source }: { name: string; source: SharedSource }) {
  const from = source.key === name ? source.env : `${source.key}, ${source.env}`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0 items-center gap-1 type-caption text-foreground-3">
          <LinkIcon aria-hidden="true" strokeWidth={2} className="size-3 text-mark" />
          Shared
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-96 break-words">Shared key: {from}</TooltipContent>
    </Tooltip>
  );
}
