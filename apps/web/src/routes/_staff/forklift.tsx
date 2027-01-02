import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { ForkliftScreen } from "@/components/forklift/forklift-screen";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * The Forklift screen (docs/sheet-requests.md). Its sound setting is kept on the device, so it is
 * rendered in the browser.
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
