import { PageHeader } from "@/components/q/page-header";
import { Skeleton } from "@/components/q/skeleton";

/** 4 static dither-25 skeleton rows. */
export default function Loading() {
  return (
    <>
      <PageHeader title="API tokens" />
      <div role="status" aria-busy="true" aria-label="Loading API tokens" className="border border-frame bg-surface">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex h-10 items-center gap-6 border-line border-b px-3 last:border-0">
            <Skeleton className="w-40" />
            <Skeleton className="w-24 max-md:hidden" />
            <Skeleton className="w-18 max-md:hidden" />
            <Skeleton className="ml-auto w-16" />
          </div>
        ))}
      </div>
    </>
  );
}
