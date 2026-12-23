import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { ForkliftScreen } from "@/components/purchasing/expected/forklift-screen";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * The forklift drivers' tablet: what is expected today and tomorrow (and anything late), in
 * large text with no prices, and a Receive button for those who book goods in. The staff
 * layout gives it the whole screen, as it does the shop floor's tablet.
 */
export const Route = createFileRoute("/_staff/expected-deliveries/forklift")({
  component: ForkliftPage,
});

function ForkliftPage() {
  return (
    <ClientOnly fallback={<ForkliftSkeleton />}>
      <ForkliftScreen />
    </ClientOnly>
  );
}

function ForkliftSkeleton() {
  return (
    <div className="grid gap-4 p-4" role="status" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-14 rounded-xl" />
      <Skeleton className="h-[70dvh] rounded-xl" />
    </div>
  );
}
