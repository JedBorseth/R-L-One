import { useRouterState } from "@tanstack/react-router";
import { figuresHidden } from "@/components/app/hidden-figures";
import { Page, Panel } from "@/components/app/page";
import { DataTableSkeleton } from "@/components/data-table/data-table-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { getCachedSessionUser } from "@/lib/session-cache";

/**
 * Fallback rendered inside the staff shell when a route chunk has not been
 * preloaded yet and takes a moment to download. Keeps the sidebar and header
 * interactive while the destination screen arrives.
 */
export function RoutePendingSkeleton() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const user = getCachedSessionUser();
  // No tiles for a list page whose figures the user hid (`page-figures.tsx`).
  const hidden = user !== undefined && figuresHidden(user.id, pathname);
  return (
    <Page>
      <div className="flex flex-col gap-6" role="status" aria-busy="true" aria-label="Loading page">
        <div className="space-y-2">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        {!hidden && (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="bg-card shadow-card h-[118px] rounded-xl p-5">
                <Skeleton className="h-3.5 w-24" />
                <Skeleton className="mt-4 h-7 w-16" />
              </div>
            ))}
          </div>
        )}
        <Panel>
          <DataTableSkeleton columns={6} />
        </Panel>
      </div>
    </Page>
  );
}
