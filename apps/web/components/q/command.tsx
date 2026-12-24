"use client";

import { CheckIcon, CopyIcon } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/** A command to run in a terminal, with a copy button. Never holds a credential. */
export function Command({ children: command }: { children: string }) {
  const [copied, setCopied] = React.useState(false);
  React.useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
    } catch {
      toast("Select the command and copy it manually.");
    }
  }

  return (
    <div className="flex min-w-0 items-center gap-2 bg-surface py-1 pr-1 pl-3 text-foreground">
      <code className="min-w-0 flex-1 select-all py-1.5 type-mono whitespace-pre-wrap [overflow-wrap:anywhere]">
        {command}
      </code>
      <Button size="icon" variant="ghost" aria-label={copied ? "Copied" : `Copy ${command}`} onClick={copy}>
        {copied ? <CheckIcon className="q-check" /> : <CopyIcon />}
      </Button>
    </div>
  );
}
