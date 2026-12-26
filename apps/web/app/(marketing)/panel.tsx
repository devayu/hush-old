import Image, { type StaticImageData } from "next/image";
import type * as React from "react";
import { cn } from "@/lib/utils";
import { Reveal } from "./reveal";

/** The column every section of the landing page stands in. Frames run to its edges, and to the screen's on a phone. */
export const COLUMN = "mx-auto w-full max-w-[1440px] md:px-8 lg:px-12";
/** Headings start on the same line as the frames. On a phone those run to the edge of the screen, and text does not. */
export const INSET = "max-md:px-5 max-md:sm:px-8";

export function Section({ id, className, ...props }: React.ComponentProps<"section"> & { id: string }) {
  return <Reveal aria-labelledby={id} className={cn(COLUMN, "pt-32 md:pt-48", className)} {...props} />;
}

/** What it is, then the rest of the thought in a quieter ink. */
export function Title({ id, children, rest }: { id: string; children: React.ReactNode; rest?: React.ReactNode }) {
  return (
    <h2 id={id} className="reveal type-section text-balance">
      {children} {rest && <span className="text-foreground-3 sm:block">{rest}</span>}
    </h2>
  );
}

/** One frame, split into panels by a line. */
export function Frame({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      className={cn(
        "reveal mt-14 grid divide-y divide-border border-y border-border [--i:1] md:mt-20 md:divide-x md:divide-y-0 md:border-x",
        className,
      )}
      {...props}
    />
  );
}

/** Something real on top, and a name with a few words under it. */
export function Panel({
  name,
  line,
  className,
  children,
}: {
  name: string;
  line: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <li className={cn("flex min-w-0 flex-col", className)}>
      <div className="relative h-80 overflow-hidden lg:h-[26rem]">{children}</div>
      <p className="max-w-[26rem] p-5 pt-8 type-lead text-balance text-foreground-3 sm:p-8">
        <strong className="font-semibold text-foreground">{name}</strong> {line}
      </p>
    </li>
  );
}

/**
 * Part of a picture of the dashboard, from the point `x`, `y` to the right and down until it fades out. `--u` is the
 * size of one point: fixed, so its text keeps one size, or part of the width (`cqw`), so all of it fits.
 */
export function Shot({
  light,
  dark,
  alt,
  x,
  y,
  className,
}: {
  light: StaticImageData;
  dark: StaticImageData;
  alt: string;
  x: number;
  y: number;
  className?: string;
}) {
  // The pictures have two pixels for every point.
  const place = {
    width: `calc(${light.width / 2} * var(--u))`,
    left: `calc(${-x} * var(--u))`,
    top: `calc(${-y} * var(--u))`,
  };
  const image = "absolute h-auto max-w-none";
  return (
    <div
      className={cn(
        "@container absolute top-8 right-0 bottom-0 left-5 overflow-hidden border-t border-l border-border mask-r-from-75% mask-b-from-55% [--u:0.8px] sm:left-8 lg:top-12",
        className,
      )}
    >
      <Image src={light} alt={alt} sizes="1200px" style={place} className={cn(image, "dark:hidden")} />
      <Image src={dark} alt={alt} sizes="1200px" style={place} className={cn(image, "hidden dark:block")} />
    </div>
  );
}
