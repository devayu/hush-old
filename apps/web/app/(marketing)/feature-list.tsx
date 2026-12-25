"use client";

import * as React from "react";
import { useSlidingIndicator } from "@/components/q/use-sliding-indicator";
import { cn } from "@/lib/utils";

export type Feature = {
  id: string;
  title: string;
  line: React.ReactNode;
  /** The real thing: a picture of the dashboard, or what a command prints. */
  proof: React.ReactNode;
};

/**
 * Every feature by name, and one of them shown. From 64rem the proof has a place of its own beside the list, so nothing
 * moves when you choose another. Below that it opens under its name.
 */
export function FeatureList({ items }: { items: Feature[] }) {
  const [current, setCurrent] = React.useState(items[0]?.id);
  const ids = React.useId();
  const list = React.useRef<HTMLUListElement>(null);
  const pressed = React.useRef<{ button: HTMLElement; top: number } | null>(null);

  // On a phone the one above closes at the same time. What was tapped stays under the finger.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs after another one opened
  React.useLayoutEffect(() => {
    if (!pressed.current) return;
    const { button, top } = pressed.current;
    pressed.current = null;
    window.scrollBy({ top: button.getBoundingClientRect().top - top, behavior: "instant" });
  }, [current]);

  useSlidingIndicator("features", list, '[aria-expanded="true"]', current ?? null);

  return (
    <ul ref={list} className="feature-list relative">
      <li aria-hidden="true" className="q-glide-indicator" />
      {items.map(({ id, title, line, proof }, i) => {
        const open = id === current;
        return (
          <li key={id}>
            <h3 className="reveal relative lg:w-[38%]" style={{ "--i": Math.min(i + 1, 6) } as React.CSSProperties}>
              <button
                type="button"
                aria-expanded={open}
                aria-controls={`${ids}-${id}`}
                onClick={(e) => {
                  pressed.current = { button: e.currentTarget, top: e.currentTarget.getBoundingClientRect().top };
                  setCurrent(id);
                }}
                className={cn(
                  "grid w-full grid-cols-[auto_minmax(0,1fr)] gap-x-4 px-4 py-3 text-left motion-safe:transition-colors",
                  !open && "hover:bg-surface",
                )}
              >
                <span aria-hidden="true" className="mt-2 size-2 shrink-0 border border-mark">
                  {open && <span className="q-check block size-full bg-mark" />}
                </span>
                <span className="grid gap-0.5">
                  <span className="type-read font-semibold text-foreground">{title}</span>
                  <span className="type-body text-pretty text-foreground-2">{line}</span>
                </span>
              </button>
            </h3>
            <div
              id={`${ids}-${id}`}
              data-open={open || undefined}
              className={cn(
                "feature-proof h-80 pt-3 pb-6 sm:h-[29rem] lg:absolute lg:top-0 lg:right-0 lg:left-[calc(38%+3rem)] lg:aspect-[1040/764] lg:h-auto lg:py-0 xl:aspect-auto xl:h-full",
                // Out of sight but laid out on wide screens, so its picture is there before it is asked for.
                !open && "max-lg:hidden lg:invisible",
              )}
            >
              {proof}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
