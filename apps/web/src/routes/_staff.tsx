import { isOutsideOnly } from "@rl-one/domain";
import {
  createFileRoute,
  Outlet,
  redirect,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { NoAccess, NoAccessYet, PreviewBanner } from "@/components/app/access-gate";
import { AppHeader, CommandMenu, type CommandMenuHandle } from "@/components/app/app-header";
import { AppSidebar } from "@/components/app/app-sidebar";
import { IsThatRight } from "@/components/app/is-that-right";
import { useCountScreens } from "@/components/app/menu-usage";
import { navItemFor } from "@/components/app/nav";
import { isOutsidePage, OutsideShell } from "@/components/app/outside-shell";
import { PageEditing } from "@/components/app/page-editing";
import { SignInAgain } from "@/components/app/sign-in-again";
import { usePwa } from "@/components/app/use-pwa";
import { showHelp, useHelpView } from "@/components/help/help-store";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAnalytics } from "@/lib/analytics";
import { AppRegistryProvider } from "@/lib/atom-registry";
import { CompactView } from "@/lib/compact-view";
import { useTrackDashboardVisits } from "@/lib/from-dashboard";
import { useLiveUpdates } from "@/lib/live-updates";
import { usePrefetchOnTheWay } from "@/lib/prefetch-routes";
import { preloadable } from "@/lib/preloadable";
import {
  askToSignInAgain,
  getCachedSessionUser,
  onAccessRefused,
  setCachedSessionUser,
} from "@/lib/session-cache";
import { useSignOut } from "@/lib/use-sign-out";
import { getSessionUser } from "@/server/session";

/**
 * Every staff page lives under this pathless layout, so none of them renders
 * without a signed-in user. Public pages (sign-in, customer order-status links
 * under `/s/`) sit outside it.
 *
 * On SSR (and the first client entry), `beforeLoad` verifies the session with
 * the server. Once hydrated in the browser, subsequent client-side navigations
 * reuse the cached user synchronously so clicking a link navigates immediately
 * to the destination screen and its skeleton loaders; every `/rpc` request
 * still enforces the session cookie on the server.
 *
 * The user comes with their access (roles, permissions, status). A pending or disabled
 * user sees only a page saying so; a screen whose nav entry needs a permission the user
 * lacks shows "no access" (the backend refuses its RPCs regardless). Somebody from outside the
 * company gets a shell of their own, with their one page (`OutsideShell`).
 */
export const Route = createFileRoute("/_staff")({
  beforeLoad: ({ location }) => {
    const cached = getCachedSessionUser();
    if (cached) return { user: cached };
    return getSessionUser().then(async (user) => {
      // Signed out with something typed on the page (moving about it, or from one of its tabs):
      // they sign in over it, and then go where they were going.
      if (!user) await askToSignInAgain();
      const known = user ?? getCachedSessionUser();
      if (!known) {
        throw redirect({ to: "/sign-in", search: { redirect: location.href, error: undefined } });
      }
      setCachedSessionUser(known);
      return { user: known };
    });
  },
  component: StaffLayout,
});

const HelpPanel = preloadable<{
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}>(() => import("@/components/help/help-panel").then((m) => m.default));

/** The Help panel, loaded the first time somebody opens it. */
function Help() {
  const [wanted, setWanted] = useState(false);
  const view = useHelpView();
  if (view !== null && !wanted) setWanted(true);
  // The panel reads the view itself; the props tell a panel that didn't load to try again.
  return wanted ? (
    <HelpPanel open={view !== null} onOpenChange={(open) => !open && showHelp(null)} />
  ) : null;
}

/**
 * The atom registry every AtomRpc query resolves in, the tooltip provider and the toaster.
 * They live here rather than in the root route so the entry chunk, which the sign-in page
 * also loads, carries neither Effect nor the tooltip and toast libraries.
 */
function StaffLayout() {
  return (
    <AppRegistryProvider>
      <TooltipProvider delayDuration={300}>
        <StaffShell />
        <IsThatRight />
        <SignInAgain user={Route.useRouteContext().user} />
        <Toaster position="bottom-right" />
      </TooltipProvider>
    </AppRegistryProvider>
  );
}

/** The sidebar entry an address is under, for usage analytics. */
const sectionOf = (pathname: string) => navItemFor(pathname)?.title;

function StaffShell() {
  const { user } = Route.useRouteContext();
  // Seed the browser cache during hydration so the very first click navigates synchronously.
  // Once for each user read: a redraw must not bring back one the server has since refused.
  const seeded = useRef<typeof user>(undefined);
  if (seeded.current !== user) {
    seeded.current = user;
    setCachedSessionUser(user);
  }
  const router = useRouter();
  useEffect(() => onAccessRefused(() => void router.invalidate()), [router]);
  const signOut = useSignOut();
  // The menu holds its own open state, so opening it doesn't redraw the layout behind it.
  const searchMenu = useRef<CommandMenuHandle>(null);
  const openSearch = useCallback(() => searchMenu.current?.open(), []);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  useCountScreens(user.id);
  useTrackDashboardVisits();
  usePrefetchOnTheWay();
  useLiveUpdates(user.status === "active");
  usePwa(user.status === "active");
  const navItem = navItemFor(pathname);
  useAnalytics(user, sectionOf);
  const required = navItem?.requires;
  // Driver mode is for drivers, and for despatch staff covering for one.
  const allowed =
    pathname === "/driver"
      ? user.permissions.includes("deliveries.drive") || user.permissions.includes("despatch.edit")
      : required === undefined || user.permissions.includes(required);

  if (user.status !== "active") return <NoAccessYet user={user} onSignOut={signOut} />;

  // Somebody from outside the company has the one page, with none of RL One around it.
  if (isOutsideOnly(user.permissions)) {
    return (
      <OutsideShell user={user} onSignOut={signOut}>
        {isOutsidePage(pathname) ? <Outlet /> : <NoAccess />}
        <Help />
      </OutsideShell>
    );
  }

  // A machine's tablet shows its jobs and clock on the whole screen; so do a driver's phone and
  // the forklift drivers' tablets.
  const fullScreen =
    pathname === "/floor" ||
    pathname === "/driver" ||
    pathname === "/forklift" ||
    pathname === "/expected-deliveries/forklift";
  if (fullScreen && allowed) {
    return (
      <>
        {user.previewRole && <PreviewBanner role={user.previewRole} />}
        <Outlet />
      </>
    );
  }

  return (
    <SidebarProvider>
      <CompactView />
      <AppSidebar user={user} onSearch={openSearch} onSignOut={signOut} />
      <SidebarInset className="min-w-0">
        {user.previewRole && <PreviewBanner role={user.previewRole} />}
        <PageEditing />
        <AppHeader onSearch={openSearch} />
        <div className="flex-1">{allowed ? <Outlet /> : <NoAccess needs={required} />}</div>
      </SidebarInset>
      <CommandMenu handle={searchMenu} user={user} onSignOut={signOut} />
      <Help />
    </SidebarProvider>
  );
}
