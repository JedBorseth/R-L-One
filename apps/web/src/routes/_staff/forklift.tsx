import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { ForkliftScreen } from "@/components/forklift/forklift-screen";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * The Forklift screen (docs/sheet-requests.md): the machines' requests for sheets, what each
 * machine is running and what is next, on the forklift's tablet. The staff layout gives it the
 * whole screen, as it does the shop floor's tablet. Its sound setting is kept on the device, so
 * it is rendered in the browser.
 */
export const Route = createFileRoute("/_staff/forklift")({
  component: ForkliftPage,
});

function ForkliftPage() {
  return (
    <ClientOnly
      fallback={
        <div className="grid gap-4 p-4" role="status" aria-busy="true" aria-label="Loading">
          <Skeleton className="h-14 rounded-xl" />
          <Skeleton className="h-[70dvh] rounded-xl" />
        </div>
      }
    >
      <ForkliftScreen />
    </ClientOnly>
  );
}
