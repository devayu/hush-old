import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Square, 1px-framed buttons. Press feedback is an instant fill swap plus a 1px
 * drop (no scale, no transition; the drop is off under reduced motion).
 * Disabled = 40% opacity, not-allowed, no hover. Primary is the inverted foreground.
 */
const buttonVariants = cva(
  "inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap border type-body-strong motion-safe:active:not-disabled:not-aria-disabled:translate-y-px disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary:
          "border-primary bg-primary text-primary-foreground enabled:hover:border-primary-hover enabled:hover:bg-primary-hover enabled:active:bg-primary-hover",
        secondary: "border-frame bg-surface text-foreground enabled:hover:bg-hover enabled:active:bg-hover",
        ghost: "border-transparent bg-transparent text-foreground enabled:hover:bg-hover enabled:active:bg-hover",
        destructive:
          "border-destructive bg-destructive text-white enabled:hover:border-destructive-hover enabled:hover:bg-destructive-hover",
        "destructive-ghost":
          "border-transparent bg-transparent text-destructive-text enabled:hover:bg-destructive-subtle enabled:active:bg-destructive-subtle",
      },
      size: {
        default: "h-8 px-3 max-sm:h-11",
        form: "h-9 px-4 max-sm:h-11",
        icon: "size-8 max-sm:size-11",
      },
    },
    defaultVariants: { variant: "secondary", size: "default" },
  },
);

export type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  };

function Button({ className, variant, size, asChild = false, type, ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      data-slot="button"
      type={asChild ? undefined : (type ?? "button")}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { Button, buttonVariants };
