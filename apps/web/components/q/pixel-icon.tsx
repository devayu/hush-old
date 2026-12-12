import { cn } from "@/lib/utils";

const paths = {
  lock: "M5 1h6v1h1v1h1v4h2v8H1V7h2V3h1V2h1z M6 3v1H5v3h6V4h-1V3z M7 9v4h2V9z",
  folder: "M1 2h6v1h1v1h7v10H1z M2 5v1h12V5z",
  key: "M9 1h5v1h1v5h-1v1h-1v1H9v1H8v1H7v2H5v2H1v-4h1v-1h1V9h1V8h1V7h2V3h1V2h1z M11 3v2h2V3z",
  log: "M2 1h9v1h1v1h1v1h1v11H2z M4 5v1h6V5z M4 8v1h8V8z M4 11v1h6v-1z",
  spark: "M7 0h2v4h1v2h2v1h4v2h-4v1h-2v2H9v4H7v-4H6v-2H4V9H0V7h4V6h2V4h1z",
};

export function PixelIcon({ name, className }: { name: keyof typeof paths; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="currentColor"
      shapeRendering="crispEdges"
      className={cn("size-4 shrink-0", className)}
    >
      <path fillRule="evenodd" d={paths[name]} />
    </svg>
  );
}
