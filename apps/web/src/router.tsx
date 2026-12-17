import { createRouter } from "@tanstack/react-router";
import { ErrorPage, NotFoundPage } from "./components/app/route-fallbacks";
import { RoutePendingSkeleton } from "./components/app/route-pending-skeleton";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  const router = createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadDelay: 50,
    defaultPendingMs: 100,
    defaultPendingMinMs: 200,
    defaultPendingComponent: RoutePendingSkeleton,
    // Both render inside the staff layout when the user is signed in, and alone elsewhere.
    defaultNotFoundComponent: NotFoundPage,
    defaultErrorComponent: ErrorPage,
  });
  // A filter or tab replaces the address of the page it is on. The page stays where it is
  // scrolled to, with the list's frozen head under the user's hand; a list brings its first
  // row back itself (`components/data-table/frozen.tsx`).
  const commit = router.commitLocation;
  router.commitLocation = (next) =>
    commit({
      ...next,
      resetScroll:
        next.resetScroll ??
        !(next.replace === true && next.pathname === router.latestLocation.pathname),
    });
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
