import { PixelHeading } from "./pixel-heading";

/**
 * "quickie" in pixel-22 followed by a 6x6 accent square, one of the few green
 * things on any screen. `short` renders the rail's "q".
 */
export function Wordmark({ short = false, className }: { short?: boolean; className?: string }) {
  return (
    <PixelHeading size={22} as="p" aria-label={short ? "quickie" : undefined} className={className}>
      {short ? "q" : "quickie"}
      <span aria-hidden="true" className="ml-1 inline-block size-1.5 bg-accent align-baseline" />
    </PixelHeading>
  );
}
