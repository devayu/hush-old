import { PixelHeading } from "./pixel-heading";

/**
 * "hush" in pixel-22 followed by a 6x6 accent square, one of the few green
 * things on any screen. `short` renders the rail's "h".
 */
export function Wordmark({ short = false, className }: { short?: boolean; className?: string }) {
  return (
    <PixelHeading size={22} as="p" aria-label={short ? "hush" : undefined} className={className}>
      {short ? "h" : "hush"}
      <span aria-hidden="true" className="ml-1 inline-block size-1.5 bg-accent align-baseline" />
    </PixelHeading>
  );
}
