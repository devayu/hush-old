import { cn } from "@/lib/utils";

/**
 * Three 4x4 cells; the active one steps every 150ms (`steps(3)`).
 * Under reduced motion the cursor stays still; the button's verb label carries the state.
 */
export function BlockLoader({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn("relative inline-flex h-1 w-5 shrink-0 gap-1", className)}>
      <span className="size-1 bg-current opacity-30" />
      <span className="size-1 bg-current opacity-30" />
      <span className="size-1 bg-current opacity-30" />
      <span className="q-block-loader-cursor absolute top-0 left-0 size-1 bg-current" />
    </span>
  );
}
