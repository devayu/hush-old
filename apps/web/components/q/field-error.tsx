import { CircleAlertIcon } from "lucide-react";
import type * as React from "react";

/** Destructive-text caption with an icon, under a field. Pair with aria-invalid + aria-describedby on the input. */
export function FieldError({ id, children }: { id: string; children?: React.ReactNode }) {
  if (!children) return null;
  return (
    <p id={id} className="flex items-start gap-1 type-caption text-destructive-text text-pretty">
      <CircleAlertIcon className="mt-0.5 size-3 shrink-0" strokeWidth={2} aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}
