import { cn } from "@/lib/utils";

/** 8x8 state square. Shape carries meaning next to a word: solid = set/active, hollow = missing/expired. */
export function Mark({ kind, className }: { kind: "solid" | "hollow-warning" | "muted"; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-2 shrink-0",
        kind === "solid" && "bg-foreground-2",
        kind === "hollow-warning" && "border border-warning",
        kind === "muted" && "border border-frame",
        className,
      )}
    />
  );
}
