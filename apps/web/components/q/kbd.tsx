import { cn } from "@/lib/utils";

/** The key that triggers a control. Hidden on phones and from screen readers, which get `aria-keyshortcuts`. */
export function Kbd({ children, className }: { children: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "border border-line bg-surface px-1.5 py-0.5 type-pixel-11 text-foreground-3 max-sm:hidden",
        className,
      )}
    >
      {children}
    </span>
  );
}
