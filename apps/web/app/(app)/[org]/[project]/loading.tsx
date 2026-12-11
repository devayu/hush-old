import { Skeleton } from "@/components/q/skeleton";

/** Matrix loading: header + tabs placeholders, three stat blocks, 10 skeleton rows. Static; fades in after 150ms. */
export default function Loading() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading project" className="q-delayed">
      <div className="mb-6 flex h-11 items-center">
        <Skeleton className="h-8 w-48" />
      </div>
      <div className="mb-6 flex h-10 items-center gap-6 border-line border-b">
        <Skeleton className="w-16" />
        <Skeleton className="w-10" />
        <Skeleton className="w-14" />
        <Skeleton className="w-10" />
      </div>
      <div className="flex flex-col gap-8">
        <div className="flex gap-12">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col gap-1">
              <Skeleton className="h-[33px] w-12" />
              <Skeleton className="h-3 w-16" />
            </div>
          ))}
        </div>
        <div className="border border-line bg-surface">
          <div className="flex h-14 items-center gap-6 border-line border-b px-3">
            <Skeleton className="w-10" />
          </div>
          {Array.from({ length: 10 }, (_, i) => i).map((i) => (
            <div key={i} className="flex h-10 items-center gap-6 border-line border-b px-3 last:border-0">
              <Skeleton className="w-48" />
              <Skeleton className="w-16" />
              <Skeleton className="w-16 max-sm:hidden" />
              <Skeleton className="w-16 max-sm:hidden" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
