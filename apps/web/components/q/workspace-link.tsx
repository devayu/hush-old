"use client";

import Link, { useLinkStatus } from "next/link";
import { useRouter } from "next/navigation";
import { type ComponentProps, useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/** Sent when a page is about to be left. Open secret values hide on it, however long the next page takes. */
export const LEAVING = "hush:leaving";
export const announceLeaving = () => document.dispatchEvent(new Event(LEAVING));

/** A row of blocks that fills while the next page loads. Fast pages arrive before it shows. Needs a `relative` parent. */
export function NavigationProgress({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-nav-pending=""
      className={cn("pointer-events-none absolute inset-x-0 bottom-0 h-1", className)}
    />
  );
}

function LinkProgress() {
  return useLinkStatus().pending ? <NavigationProgress /> : null;
}

/** Warm only the destination the user is aiming for, never every project in the grid. */
export function WorkspaceLink({
  href,
  children,
  ...props
}: Omit<ComponentProps<typeof Link>, "href" | "prefetch"> & { href: string }) {
  const router = useRouter();
  const timer = useRef<number | undefined>(undefined);
  const cancel = () => window.clearTimeout(timer.current);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  function warm() {
    cancel();
    if (window.location.pathname !== href) router.prefetch(href, { kind: "full" });
  }
  return (
    <Link
      {...props}
      href={href}
      prefetch={false}
      onMouseEnter={(e) => {
        props.onMouseEnter?.(e);
        cancel();
        timer.current = window.setTimeout(warm, 65);
      }}
      onMouseLeave={(e) => {
        cancel();
        props.onMouseLeave?.(e);
      }}
      onFocus={(e) => {
        props.onFocus?.(e);
        if (e.currentTarget.matches(":focus-visible")) warm();
      }}
      onNavigate={(e) => {
        props.onNavigate?.(e);
        announceLeaving();
      }}
      onPointerDown={(e) => {
        props.onPointerDown?.(e);
        // A quick click beats the timer. Loading while the button is still down saves about 80 ms.
        if (e.button === 0) warm();
      }}
      onTouchStart={(e) => {
        props.onTouchStart?.(e);
        warm();
      }}
      onClick={(e) => {
        cancel();
        props.onClick?.(e);
      }}
    >
      {children}
      <LinkProgress />
    </Link>
  );
}
