import { PageHeader } from "@/components/q/page-header";
import { Skeleton } from "@/components/q/skeleton";

/** 5 static dither-25 skeleton rows: 160, 72, 40 and 64px blocks. Instant swap to content. */
export default function Loading() {
  return (
    <>
      <PageHeader title="Projects" />
      <div role="status" aria-busy="true" aria-label="Loading projects" className="border border-frame bg-surface">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex h-12 items-center gap-6 border-line border-b px-3 last:border-0">
            <Skeleton className="w-40" />
            <Skeleton className="w-18 max-md:hidden" />
            <Skeleton className="w-10 max-md:hidden" />
            <Skeleton className="ml-auto w-16" />
          </div>
        ))}
      </div>
    </>
  );
}
