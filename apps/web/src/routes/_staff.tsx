import { createFileRoute, Outlet, redirect, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { AppHeader, CommandMenu } from "@/components/app/app-header";
import { AppSidebar } from "@/components/app/app-sidebar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { authClient } from "@/lib/auth-client";
import { getSessionUser } from "@/server/session";

/**
 * Every staff page lives under this pathless layout, so none of them renders
 * without a signed-in user. Public pages (sign-in, customer order-status links
 * under `/s/`) sit outside it.
 */
export const Route = createFileRoute("/_staff")({
  beforeLoad: async ({ location }) => {
    const user = await getSessionUser();
    if (!user) {
      throw redirect({ to: "/sign-in", search: { redirect: location.href, error: undefined } });
    }
    return { user };
  },
  component: StaffLayout,
});

function StaffLayout() {
  const { user } = Route.useRouteContext();
  const router = useRouter();
  const [searchOpen, setSearchOpen] = useState(false);

  const signOut = async () => {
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
