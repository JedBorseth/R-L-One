import { createFileRoute, Outlet, redirect, useRouterState } from "@tanstack/react-router";
import { useCallback, useState } from "react";
import { NoAccess, NoAccessYet, PreviewBanner } from "@/components/app/access-gate";
import { AppHeader, CommandMenu } from "@/components/app/app-header";
import { AppSidebar } from "@/components/app/app-sidebar";
import { useCountScreens } from "@/components/app/menu-usage";
import { navItemFor } from "@/components/app/nav";
import { OpenSearchContext } from "@/components/app/open-search";
import { usePwa } from "@/components/app/use-pwa";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAnalytics } from "@/lib/analytics";
import { AppRegistryProvider } from "@/lib/atom-registry";
import { CompactView } from "@/lib/compact-view";
import { useLiveUpdates } from "@/lib/live-updates";
import { getCachedSessionUser, setCachedSessionUser } from "@/lib/session-cache";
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
 * lacks shows "no access" (the backend refuses its RPCs regardless).
 */
export const Route = createFileRoute("/_staff")({
  beforeLoad: ({ location }) => {
    const cached = getCachedSessionUser();
    if (cached) return { user: cached };
    return getSessionUser().then((user) => {
      if (!user) {
        throw redirect({ to: "/sign-in", search: { redirect: location.href, error: undefined } });
      }
      setCachedSessionUser(user);
      return { user };
    });
  },
  component: StaffLayout,
});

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
        <Toaster position="bottom-right" />
      </TooltipProvider>
    </AppRegistryProvider>
  );
}

function StaffShell() {
  const { user } = Route.useRouteContext();
  // Seed the browser cache during hydration so the very first click navigates synchronously.
  setCachedSessionUser(user);
  const signOut = useSignOut();
  const [searchOpen, setSearchOpen] = useState(false);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  useCountScreens(user.id);
  useLiveUpdates(user.status === "active");
  usePwa(user.status === "active");
  const navItem = navItemFor(pathname);
  useAnalytics(user, navItem?.title);
  const required = navItem?.requires;
  // Driver mode is for drivers, and for despatch staff covering for one.
  const allowed =
    pathname === "/driver"
      ? user.permissions.includes("deliveries.drive") || user.permissions.includes("despatch.edit")
      : required === undefined || user.permissions.includes(required);

  if (user.status !== "active") return <NoAccessYet user={user} onSignOut={signOut} />;

  // A machine's tablet shows its jobs and clock on the whole screen; so does a driver's phone.
  // The tablet keeps ⌘K, and its own button for it.
  if (pathname === "/floor" && allowed) {
    return (
      <OpenSearchContext.Provider value={openSearch}>
        {user.previewRole && <PreviewBanner role={user.previewRole} />}
        <Outlet />
        <CommandMenu
          open={searchOpen}
          onOpenChange={setSearchOpen}
          user={user}
          onSignOut={signOut}
        />
      </OpenSearchContext.Provider>
    );
  }
  if (pathname === "/driver" && allowed) {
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
      <AppSidebar user={user} onSearch={() => setSearchOpen(true)} onSignOut={signOut} />
      <SidebarInset className="min-w-0">
        {user.previewRole && <PreviewBanner role={user.previewRole} />}
        <AppHeader onSearch={() => setSearchOpen(true)} />
        <div className="flex-1">{allowed ? <Outlet /> : <NoAccess />}</div>
      </SidebarInset>
      <CommandMenu open={searchOpen} onOpenChange={setSearchOpen} user={user} onSignOut={signOut} />
    </SidebarProvider>
  );
}
