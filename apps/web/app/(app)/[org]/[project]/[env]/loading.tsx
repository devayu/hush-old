import { DitherRule } from "@/components/q/dither";
import { Skeleton } from "@/components/q/skeleton";

/** Secrets loading: header, tabs and toolbar placeholders, then 8 static skeleton rows. */
export default function Loading() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading secrets">
      <div className="mb-6 flex flex-col gap-6">
        <div className="flex h-11 items-center">
          <Skeleton className="h-8 w-48" />
        </div>
        <DitherRule />
      </div>
      <div className="mb-4 flex h-10 items-center gap-6 border-line border-b">
        <Skeleton className="w-16" />
        <Skeleton className="w-10" />
        <Skeleton className="w-14" />
        <Skeleton className="w-10" />
      </div>
      <div className="mb-4 flex h-9 items-center">
        <Skeleton className="h-9 w-64 max-sm:w-full" />
      </div>
      <div className="border border-frame bg-surface">
        <div className="h-10 border-frame border-b" />
        {Array.from({ length: 8 }, (_, i) => i).map((i) => (
          <div key={i} className="flex h-10 items-center gap-6 border-line border-b px-3 last:border-0 max-sm:h-14">
            <Skeleton className="w-56" />
            <Skeleton className="w-24 max-md:hidden" />
            <Skeleton className="w-8 max-md:hidden" />
            <Skeleton className="w-14 max-md:hidden" />
            <Skeleton className="ml-auto w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}
