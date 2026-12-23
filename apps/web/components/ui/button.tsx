import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type * as React from "react";
import { PixelField } from "@/components/q/pixel-field";
import { cn } from "@/lib/utils";

/**
 * Sharp 0px architectural buttons. Primary, secondary, and destructive buttons wear
 * protruding 1px drafting hairlines (.draft-btn) that extend past all four corners;
 * ghost and inline icon actions stay clean so dense rows remain uncluttered.
 */
const buttonVariants = cva(
  "inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-none type-body-strong transition-[background-color,border-color,color,transform] duration-150 motion-safe:active:not-disabled:not-aria-disabled:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:cursor-not-allowed aria-disabled:opacity-40 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "draft-btn draft-btn-primary bg-primary text-primary-foreground",
        secondary: "draft-btn bg-plate text-foreground",
        inverse: "draft-btn draft-btn-inverse bg-white text-(--cobalt)",
        ghost:
          "border border-transparent bg-transparent text-foreground enabled:hover:bg-hover enabled:active:bg-hover",
        destructive:
          "draft-btn draft-btn-destructive bg-destructive text-white enabled:hover:bg-destructive-hover enabled:active:bg-destructive-hover",
        "destructive-ghost":
          "border border-transparent bg-transparent text-destructive-text enabled:hover:bg-destructive-subtle enabled:active:bg-destructive-subtle",
      },
      size: {
        default: "h-8 px-3 max-sm:h-11",
        form: "h-9 px-4 max-sm:h-11",
        hero: "h-11 px-5 text-[16px]",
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

function Button({ className, variant, size, asChild = false, type, children, ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      data-slot="button"
      type={asChild ? undefined : (type ?? "button")}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    >
      {(!variant || variant === "primary" || variant === "secondary" || variant === "inverse") && (
        <PixelField compact />
      )}
      {asChild ? <Slot.Slottable>{children}</Slot.Slottable> : children}
    </Comp>
  );
}

export { Button, buttonVariants };
