import { createRouter } from "@tanstack/react-router";
import { RoutePendingSkeleton } from "./components/app/route-pending-skeleton";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadDelay: 50,
    defaultPendingMs: 100,
    defaultPendingMinMs: 200,
    defaultPendingComponent: RoutePendingSkeleton,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
