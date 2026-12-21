import { type ParsedLocation, useRouter, useRouterState } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import { type MouseEvent, useEffect, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";

/**
 * "← Dashboard" on the screen the user opened from the dashboard (Trello card 61).
 *
 * Rather than every dashboard link carrying a flag, the staff layout watches navigation
 * (`useTrackDashboardVisits`): when the user leaves the dashboard for another screen, that
 * history entry is remembered as reached from the dashboard, with the dashboard's address
 * (its tab, `?dashboard=sales`) and its place in the history. Filters and tabs on the screen
 * they landed on keep it; opening a record from there does not, so the record keeps its
 * normal breadcrumbs. Kept in session storage, so a reload or browser back and forward still
 * finds it. A page the browser loads whole from a dashboard link (clicked before the dashboard
 * finished loading, or opened in a new tab) is found by its referrer instead.
 *
 * Going back steps the browser's history back to the dashboard entry when it is still
 * there, so the dashboard comes back scrolled where the user left it.
 */
export interface DashboardVisit {
  /** The dashboard's address when the user left it ("/?dashboard=sales"). */
  readonly href: string;
  /** Its index in the browser history (`__TSR_index`). */
  readonly index: number;
}

const storageKey = "rl-one:from-dashboard";
/** History entries remembered; older ones are dropped first. */
const limit = 100;

let visits: Record<string, DashboardVisit> | undefined;
const listeners = new Set<() => void>();

const isBrowser = () => typeof window !== "undefined";

function read(): Record<string, DashboardVisit> {
  if (visits) return visits;
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(storageKey) ?? "{}");
    visits = parsed && typeof parsed === "object" ? (parsed as Record<string, DashboardVisit>) : {};
  } catch {
    visits = {};
  }
  return visits;
}

function remember(key: string, visit: DashboardVisit) {
  const current = read();
  if (current[key]?.href === visit.href && current[key]?.index === visit.index) return;
  const entries = Object.entries(current).filter(([k]) => k !== key);
  visits = Object.fromEntries([...entries.slice(-(limit - 1)), [key, visit]]);
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify(visits));
  } catch {
    // Storage full or blocked: the link still shows until the tab reloads.
  }
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const keyOf = (location: ParsedLocation): string | undefined =>
  location.state.__TSR_key ?? location.state.key;
const indexOf = (location: ParsedLocation): number | undefined => location.state.__TSR_index;

/**
 * A page the browser loaded whole after a link on the dashboard: one clicked before the
 * dashboard had finished loading, or opened in a new tab. The router saw no navigation, but
 * the browser says where the user came from.
 */
function rememberPageLoadFromDashboard(location: ParsedLocation) {
  const key = keyOf(location);
  const index = indexOf(location);
  if (!key || index === undefined || location.pathname === "/" || read()[key]) return;
  // A reload or browser back keeps the referrer of the first load; only a fresh one counts.
  const [load] = performance.getEntriesByType("navigation") as Array<PerformanceNavigationTiming>;
  if (load?.type !== "navigate" || !document.referrer) return;
  let from: URL;
  try {
    from = new URL(document.referrer);
  } catch {
    return;
  }
  if (from.origin !== window.location.origin || from.pathname !== "/") return;
  // The dashboard is the entry before this one, unless this tab opened on this page.
  remember(key, {
    href: `${from.pathname}${from.search}`,
    index: window.history.length > 1 ? index - 1 : index,
  });
}

/** Mounted once, in the staff layout: remembers which history entries came from `/`. */
export function useTrackDashboardVisits() {
  const router = useRouter();
  useEffect(() => {
    rememberPageLoadFromDashboard(router.latestLocation);
    return router.subscribe("onBeforeNavigate", ({ fromLocation, toLocation }) => {
      const to = keyOf(toLocation);
      const toIndex = indexOf(toLocation);
      if (!fromLocation || !to || toIndex === undefined || toLocation.pathname === "/") return;
      const fromIndex = indexOf(fromLocation);
      if (fromIndex === undefined) return;
      if (fromLocation.pathname === "/") {
        // Forward from the dashboard only: browser back from it leads somewhere else.
        if (toIndex > fromIndex) remember(to, { href: fromLocation.href, index: fromIndex });
      } else if (fromLocation.pathname === toLocation.pathname && toIndex >= fromIndex) {
        // A filter or tab on the same screen keeps the way back.
        const from = keyOf(fromLocation);
        const visit = from ? read()[from] : undefined;
        if (visit) remember(to, visit);
      }
    });
  }, [router]);
}

/** How the current screen was reached from the dashboard, if it was. */
export function useDashboardVisit(): DashboardVisit | undefined {
  const key = useRouterState({ select: (s) => keyOf(s.location) });
  return useSyncExternalStore(
    subscribe,
    () => (key && isBrowser() ? read()[key] : undefined),
    () => undefined,
  );
}

/** A link back to the dashboard the user came from: history back when it is still there. */
export function BackToDashboard({
  visit,
  className,
  icon = true,
}: {
  readonly visit: DashboardVisit;
  readonly className?: string;
  readonly icon?: boolean;
}) {
  const router = useRouter();
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    const here = indexOf(router.state.location);
    if (here !== undefined && here > visit.index) router.history.go(visit.index - here);
    else void router.navigate({ href: visit.href });
  };
  return (
    <a
      href={visit.href}
      onClick={onClick}
      data-testid="back-to-dashboard"
      className={cn("inline-flex items-center gap-1", className)}
    >
      {icon && <ArrowLeftIcon className="size-3.5" aria-hidden />}
      Dashboard
    </a>
  );
}

/** "← Dashboard" above a page's title, when the user opened the page from the dashboard. */
export function DashboardBackLink({ className }: { readonly className?: string }) {
  const visit = useDashboardVisit();
  if (!visit) return null;
  return (
    <div className={className}>
      <BackToDashboard
        visit={visit}
        className="text-muted-foreground hover:text-foreground text-xs font-medium"
      />
    </div>
  );
}
