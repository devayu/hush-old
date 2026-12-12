"use client";

import Link, { useLinkStatus } from "next/link";
import { useRouter } from "next/navigation";
import { type ComponentProps, useEffect, useRef } from "react";

function NavigationProgress() {
  const { pending } = useLinkStatus();
  return pending ? (
    <span
      aria-hidden="true"
      data-nav-pending=""
      className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-current"
    />
  ) : null;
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
      <NavigationProgress />
    </Link>
  );
}
