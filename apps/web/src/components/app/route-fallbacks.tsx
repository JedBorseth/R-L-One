import {
  type ErrorComponentProps,
  Link,
  useMatches,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { HomeIcon, MapPinOffIcon, RotateCwIcon, TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { BrandMark } from "./brand";
import { useCrumbLabel } from "./breadcrumbs";
import { EmptyMessage, Page, Panel } from "./page";

/**
 * True when the fallback renders inside the signed-in staff layout, whose sidebar and
 * header are already on screen; elsewhere (sign-in, customer `/s/` pages, or the staff
 * layout itself failing) the fallback stands alone.
 */
const useInStaffShell = () =>
  useMatches({
    select: (matches) => matches.some((m) => m.routeId === "/_staff" && m.status === "success"),
  });

function Fallback({
  title,
  icon,
  description,
  action,
}: {
  readonly title: string;
  readonly icon: typeof MapPinOffIcon;
  readonly description: ReactNode;
  readonly action?: ReactNode;
}) {
  const inShell = useInStaffShell();
  useCrumbLabel(inShell ? title : undefined);
  if (inShell) {
    return (
      <Page>
        <Panel>
          <h1 className="sr-only">{title}</h1>
          <EmptyMessage icon={icon} title={title} description={description} action={action} />
        </Panel>
      </Page>
    );
  }
  return (
    <main className="bg-background flex min-h-screen flex-col items-center justify-center gap-6 p-4">
      <BrandMark className="size-10" />
      <div className="bg-card text-card-foreground shadow-card w-full max-w-md rounded-xl">
        <h1 className="sr-only">{title}</h1>
        <EmptyMessage icon={icon} title={title} description={description} action={action} />
      </div>
    </main>
  );
}

/** Customers reach RL One only through order-status links; they have no dashboard to go to. */
const useIsCustomerPage = () =>
  useRouterState({ select: (s) => s.location.pathname.startsWith("/s/") });

/** The router's default not-found page: an unknown address, or `notFound()` from a route. */
export function NotFoundPage() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const customer = useIsCustomerPage();
  return (
    <Fallback
      title="Page not found"
      icon={MapPinOffIcon}
      description={
        <>
          There is no page at <span className="font-mono break-all">{pathname}</span>. Check the
          address{customer ? " you were sent" : ", or pick a screen from the menu"}.
        </>
      }
      action={
        customer ? null : (
          <Button asChild variant="outline" size="sm">
            <Link to="/">
              <HomeIcon />
              Go to the dashboard
            </Link>
          </Button>
        )
      }
    />
  );
}

/**
 * The router's default error page, for a route that threw while loading or rendering.
 * Users see no error text in production; developers see the message.
 */
export function ErrorPage({ error }: ErrorComponentProps) {
  const router = useRouter();
  const customer = useIsCustomerPage();
  const detail =
    import.meta.env.DEV && error instanceof Error ? (
      <span className="mt-2 block font-mono text-xs break-all">{error.message}</span>
    ) : null;
  return (
    <Fallback
      title="Something went wrong"
      icon={TriangleAlertIcon}
      description={
        <>
          This page hit a problem and couldn't be shown.{" "}
          {customer ? "Try again in a moment." : "Try again, or go back to the dashboard."}
          {detail}
        </>
      }
      action={
        <div className="flex flex-wrap justify-center gap-2">
          {/* Invalidating re-runs the route's loaders and resets its error boundary. */}
          <Button size="sm" onClick={() => void router.invalidate()}>
            <RotateCwIcon />
            Try again
          </Button>
          {!customer && (
            <Button asChild variant="outline" size="sm">
              <Link to="/">
                <HomeIcon />
                Dashboard
              </Link>
            </Button>
          )}
        </div>
      }
    />
  );
}
