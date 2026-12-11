import { createFileRoute, Outlet, redirect, useRouter } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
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
    <>
      <header className="border-b">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <span className="font-semibold">RL One</span>
          <div className="flex items-center gap-3 text-sm">
            <span className="text-muted-foreground" data-testid="signed-in-as">
              {user.email}
            </span>
            <Button variant="outline" size="sm" onClick={signOut}>
              Sign out
            </Button>
          </div>
        </div>
      </header>
      <Outlet />
    </>
  );
}
