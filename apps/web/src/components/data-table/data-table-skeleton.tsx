import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * A table's loading state. On its own, without the table library, because the router's
 * pending fallback (in the entry chunk every page loads) draws one.
 */
export function DataTableSkeleton({ rows = 8, columns = 5 }: { rows?: number; columns?: number }) {
  return (
    <div className="w-full" role="status" aria-busy="true" aria-label="Loading">
      <div className="bg-muted/40 flex h-(--row-head-h) items-center gap-6 rounded-md border px-4">
        {Array.from({ length: columns }, (_, i) => (
          <Skeleton key={i} className="h-3 flex-1" />
        ))}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex h-(--row-h) items-center gap-6 border-b px-4">
          {Array.from({ length: columns }, (_, c) => (
            <Skeleton
              key={c}
              className={cn(
                "h-3.5 flex-1",
                c === 0 && "max-w-24",
                (r + c) % 3 === 0 && "opacity-60",
              )}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
