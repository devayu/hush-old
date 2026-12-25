"use client";

import { CheckIcon, CopyIcon } from "lucide-react";
import { toast } from "sonner";
import { Button, type ButtonProps } from "@/components/ui/button";
import { useCopied } from "./use-copied";

/** Both labels share one grid cell, so the button keeps its width. */
export function CopyPrompt({ text, ...props }: { text: string } & Pick<ButtonProps, "variant" | "size">) {
  const [copied, setCopied] = useCopied();

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      toast("Couldn't copy. Open hush.offspace.studio/agents.md and copy the text.");
    }
  }

  const label = "col-start-1 row-start-1 inline-flex items-center justify-center gap-2";
  return (
    <>
      <Button className="w-fit" onClick={copy} {...props}>
        <span className="inline-grid">
          <span className={copied ? `${label} invisible` : label}>
            <CopyIcon aria-hidden="true" />
            Copy prompt
          </span>
          <span className={copied ? label : `${label} invisible`}>
            <CheckIcon aria-hidden="true" className={copied ? "q-check" : undefined} />
            Copied
          </span>
        </span>
      </Button>
      <span role="status" className="sr-only">
        {copied ? "Prompt copied" : ""}
      </span>
    </>
  );
}
