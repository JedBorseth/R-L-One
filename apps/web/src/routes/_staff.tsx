import { RegistryContext } from "@effect/atom-react";
import { createFileRoute, Outlet, redirect, useRouter } from "@tanstack/react-router";
import { useContext, useState } from "react";
import { AppHeader, CommandMenu } from "@/components/app/app-header";
import { AppSidebar } from "@/components/app/app-sidebar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { authClient } from "@/lib/auth-client";
import {
  clearCachedSessionUser,
  getCachedSessionUser,
  setCachedSessionUser,
} from "@/lib/session-cache";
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

function StaffLayout() {
  const { user } = Route.useRouteContext();
  // Seed the browser cache during hydration so the very first click navigates synchronously.
  setCachedSessionUser(user);
  const router = useRouter();
  const registry = useContext(RegistryContext);
  const [searchOpen, setSearchOpen] = useState(false);

  const signOut = async () => {
    clearCachedSessionUser();
    registry.reset();
    await authClient.signOut();
    await router.navigate({ to: "/sign-in", search: { redirect: undefined, error: undefined } });
  };

  return (
    <SidebarProvider>
      <AppSidebar
        email={user.email}
        name={user.name}
        onSearch={() => setSearchOpen(true)}
        onSignOut={signOut}
      />
      <SidebarInset className="min-w-0">
        <AppHeader onSearch={() => setSearchOpen(true)} />
        <div className="flex-1">
          <Outlet />
        </div>
      </SidebarInset>
      <CommandMenu open={searchOpen} onOpenChange={setSearchOpen} />
    </SidebarProvider>
  );
}
