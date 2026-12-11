import { Skeleton } from "@/components/q/skeleton";

/** 5 static dither-25 skeleton rows: 160, 72, 40 and 64px blocks. */
export default function Loading() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading projects" className="border border-frame bg-surface">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="flex h-10 items-center gap-6 border-line border-b px-3 last:border-0">
          <Skeleton className="w-40" />
          <Skeleton className="w-18" />
          <Skeleton className="w-10" />
          <Skeleton className="ml-auto w-16" />
        </div>
      ))}
    </div>
  );
}
