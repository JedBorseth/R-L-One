import { createFileRoute, Outlet, redirect, useRouter } from "@tanstack/react-router";
import { AppSidebar } from "@/components/app-sidebar";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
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

  const signOut = async () => {
    await authClient.signOut();
    await router.navigate({ to: "/sign-in", search: { redirect: undefined, error: undefined } });
  };

  return (
    <SidebarProvider>
      <AppSidebar email={user.email} onSignOut={signOut} />
      <SidebarInset>
        <header className="bg-background sticky top-0 z-10 flex h-12 shrink-0 items-center gap-2 border-b px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
          <span className="text-muted-foreground text-sm">RL One</span>
        </header>
        <Outlet />
      </SidebarInset>
    </SidebarProvider>
  );
}
