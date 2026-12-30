import { createRouter } from "@tanstack/react-router";
import { ErrorPage, NotFoundPage } from "./components/app/route-fallbacks";
import { RoutePendingSkeleton } from "./components/app/route-pending-skeleton";
import { routeTree } from "./routeTree.gen";

/** Where the router keeps how far a loading page's skeleton is scrolled: no page reads it. */
const SKELETON_SCROLL = "loading";

export function getRouter() {
  /** True while the next page is still loading and its skeleton has replaced the page left. */
  let showsSkeleton = (): boolean => false;
  const router = createRouter({
    routeTree,
    scrollRestoration: true,
    // The router saves how far a page is scrolled as the user leaves it, under its history
    // entry, and until the next page has loaded it takes the page left for the one on screen.
    // A page slow enough to show its skeleton has by then replaced a long list with a short
    // page, scrolled to the top. Leaving from the skeleton (Back, or another link) would save
    // the top as the list's place, and Back would open the list at its first rows.
    getScrollRestorationKey: (location) =>
      showsSkeleton() ? SKELETON_SCROLL : location.state.__TSR_key || location.href,
    defaultPreload: "intent",
    defaultPreloadDelay: 50,
    defaultPendingMs: 100,
    defaultPendingMinMs: 200,
    defaultPendingComponent: RoutePendingSkeleton,
    // Both render inside the staff layout when the user is signed in, and alone elsewhere.
    defaultNotFoundComponent: NotFoundPage,
    defaultErrorComponent: ErrorPage,
  });
  // Only in the browser, and only during a navigation: the server writes the default key into
  // the page, and a page that has arrived is always read and saved under its own entry.
  showsSkeleton = () =>
    typeof document !== "undefined" &&
    router.state.status === "pending" &&
    router.state.matches.some((match) => match.status === "pending");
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
