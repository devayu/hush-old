"use client";

import { useTheme } from "next-themes";
import { Toaster as Sonner, type ToasterProps } from "sonner";

/** Sonner keeps its own enter/exit motion (it honours reduced motion). */
function Toaster(props: ToasterProps) {
  const { resolvedTheme } = useTheme();
  return (
    <Sonner
      theme={resolvedTheme === "light" ? "light" : "dark"}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            "flex w-[356px] items-start gap-2 border border-frame bg-elevated p-4 type-body text-foreground shadow-hard",
          description: "type-caption text-foreground-2",
          actionButton:
            "type-body-strong text-foreground underline decoration-frame underline-offset-2 hover:decoration-foreground",
        },
      }}
      {...props}
    />
  );
}

export { Toaster };
