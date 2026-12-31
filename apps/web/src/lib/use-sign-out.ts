import { RegistryContext } from "@effect/atom-react";
import { useRouter } from "@tanstack/react-router";
import { useCallback, useContext } from "react";
import { resetAnalytics } from "@/lib/analytics";
import { clearCommentDrafts } from "@/lib/comment-drafts";
import { forgetDriverPage } from "@/lib/driver-page";
import { clearCachedSessionUser } from "@/lib/session-cache";

/**
 * Signs the user out and opens the sign-in page, which returns to `redirect` afterwards.
 * The Better Auth client loads only when someone signs out, so staff pages don't download it.
 */
export function useSignOut(redirect?: string) {
  const router = useRouter();
  const registry = useContext(RegistryContext);
  return useCallback(async () => {
    const { authClient } = await import("@/lib/auth-client");
    clearCachedSessionUser();
    clearCommentDrafts();
    registry.reset();
    await forgetDriverPage();
    await resetAnalytics();
    await authClient.signOut();
    await router.navigate({ to: "/sign-in", search: { redirect, error: undefined } });
  }, [router, registry, redirect]);
}
