import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { DriverScreen } from "@/components/driver/driver-screen";
import { Skeleton } from "@/components/ui/skeleton";
import { number, searchParams, string } from "@/lib/search-params";
import { useSignOut } from "@/lib/use-sign-out";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const driverSearch = searchParams({
  /** Another driver's day, for despatch staff covering for them. */
  driver: string,
  /** A day other than today. */
  date: (value) => {
    const s = string(value);
    return s && ISO.test(s) ? s : undefined;
  },
  /** The BOL whose delivery form is open: Back closes it. */
  stop: number,
});

/**
 * Driver mode: the driver's phone, on the whole screen (docs/transport.md, "Driver mode").
 * The day and the deliveries waiting to send are kept on the device, so everything below
 * is rendered in the browser.
 */
export const Route = createFileRoute("/_staff/driver")({
  validateSearch: driverSearch,
  component: DriverPage,
});

function DriverPage() {
  const { user } = Route.useRouteContext();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const signOut = useSignOut();
  return (
    <ClientOnly
      fallback={
        <div className="grid gap-4 p-4" role="status" aria-busy="true" aria-label="Loading">
          <Skeleton className="h-14 rounded-xl" />
          <Skeleton className="h-60 rounded-xl" />
        </div>
      }
    >
      <DriverScreen
        account={user.email}
        userId={user.id}
        canCover={user.permissions.includes("despatch.edit")}
        isHome={!user.permissions.includes("despatch.view")}
        driverParam={search.driver}
        dateParam={search.date}
        stopParam={search.stop}
        onStopChange={(stop) =>
          navigate({ search: (prev) => ({ ...prev, stop }), replace: stop === undefined })
        }
        onSignOut={signOut}
        onDriverChange={(driver) =>
          navigate({ search: (prev) => ({ ...prev, driver }), replace: true })
        }
      />
    </ClientOnly>
  );
}
