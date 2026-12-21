import type { AnyRouter, RouterHistory } from "@tanstack/react-router";

/**
 * How someone got to a screen, for usage analytics (docs/analytics.md): the sidebar, the ⌘K
 * menu, a link on the page, a button or row that took them there, or the browser's own back
 * and forward. `load` is a page the browser loaded whole: the first of a visit, or a reload.
 */
export type Arrival = "sidebar" | "search" | "link" | "action" | "back" | "forward" | "load";

/** A screen someone opened: a new address, not a filter or tab on the one they were on. */
export interface ScreenView {
  readonly routeId: string | undefined;
  readonly pathname: string;
  readonly via: Arrival;
}

/** Where a click or Enter on `target` leads by, if it leads anywhere. */
const arrivalFrom = (target: EventTarget | null): Arrival => {
  const within = (selector: string) =>
    target !== null && "closest" in target && (target as Element).closest(selector) !== null;
  if (within("[cmdk-root]")) return "search";
  if (!within("a[href]")) return "action";
  return within("[data-sidebar=sidebar]") ? "sidebar" : "link";
};

/**
 * Calls `onView` once for each screen opened, starting with the one already open.
 *
 * It waits for the router to settle: the address changes before the route does, so counting
 * as either changes would count the old screen again under the new address.
 */
export const watchScreens = (
  router: AnyRouter,
  page: Pick<Document, "addEventListener" | "removeEventListener">,
  onView: (view: ScreenView) => void,
): (() => void) => {
  let lastPath: string | undefined;
  let clicked: Arrival = "action";
  let via: Arrival = "load";

  const view = () => {
    const { pathname } = router.state.location;
    if (pathname === lastPath) return;
    lastPath = pathname;
    onView({ routeId: router.state.matches.at(-1)?.routeId, pathname, via });
  };
  const onClick = (event: Event) => {
    clicked = arrivalFrom(event.target);
  };
  // Enter picks a row of the ⌘K menu, or submits a form, without a click.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") clicked = arrivalFrom(event.target);
  };

  // `AnyRouter` leaves its history untyped.
  const history: RouterHistory = router.history;
  if (router.state.resolvedLocation?.pathname === router.state.location.pathname) view();
  const unsubscribes = [
    history.subscribe(({ action }) => {
      if (action.type === "BACK") via = "back";
      else if (action.type === "FORWARD") via = "forward";
      else if (action.type === "GO") via = action.index < 0 ? "back" : "forward";
      else via = clicked;
    }),
    router.subscribe("onResolved", view),
  ];
  // Captured, so they run before the click's own handler navigates.
  page.addEventListener("click", onClick, true);
  page.addEventListener("keydown", onKeyDown, true);
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
    page.removeEventListener("click", onClick, true);
    page.removeEventListener("keydown", onKeyDown, true);
  };
};
