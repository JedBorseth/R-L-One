import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { FloorScreen } from "@/components/floor/floor-screen";
import { Skeleton } from "@/components/ui/skeleton";
import { searchParams, string } from "@/lib/search-params";

const floorSearch = searchParams({
  /** Opens this machine, and remembers it on the device. */
  machine: string,
});

/**
 * The tablet at a machine: its jobs for today and its setup, run and downtime timers. The
 * staff layout gives it the whole screen. The machine is remembered on the device, so the
 * server cannot know it and everything below is rendered in the browser.
 */
export const Route = createFileRoute("/_staff/floor")({
  validateSearch: floorSearch,
  component: FloorPage,
});

function FloorPage() {
  const { user } = Route.useRouteContext();
  const { machine } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ClientOnly fallback={<FloorSkeleton />}>
      <FloorScreen
        account={user.email}
        machineParam={machine}
        onMachineTaken={() => navigate({ search: {}, replace: true })}
      />
    </ClientOnly>
  );
}

function FloorSkeleton() {
  return (
    <div className="grid gap-4 p-4" role="status" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-14 rounded-xl" />
      <Skeleton className="h-[70dvh] rounded-xl" />
    </div>
  );
}
