"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/** Every feature by name. Beside the text on wide screens, where it follows along; above it on others. */
export function FeatureIndex({ items }: { items: { id: string; label: string }[] }) {
  const [current, setCurrent] = React.useState<string | null>(null);
  const ids = items.map((i) => i.id).join(" ");

  React.useEffect(() => {
    // The section that crosses a line a third of the way down the window.
    const watch = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setCurrent(e.target.id);
      },
      { rootMargin: "-33% 0px -66% 0px" },
    );
    for (const id of ids.split(" ")) {
      const section = document.getElementById(id);
      if (section) watch.observe(section);
    }
    return () => watch.disconnect();
  }, [ids]);

  return (
    <nav aria-label="Features" className="self-start xl:sticky xl:top-16">
      <ul className="grid grid-cols-2 gap-x-6 sm:grid-cols-4 xl:grid-cols-1">
        {items.map(({ id, label }) => (
          <li key={id}>
            <a
              href={`#${id}`}
              aria-current={current === id ? "location" : undefined}
              className={cn(
                "group flex min-h-11 items-center gap-3 type-read text-foreground-2 hover:text-foreground xl:min-h-10",
                current === id && "xl:font-medium xl:text-foreground",
              )}
            >
              <span
                aria-hidden="true"
                className={cn("size-2 shrink-0 border border-mark", current === id && "xl:bg-mark")}
              />
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
