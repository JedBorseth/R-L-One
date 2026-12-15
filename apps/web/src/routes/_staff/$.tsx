import { createFileRoute } from "@tanstack/react-router";
import { NotFoundPage } from "@/components/app/route-fallbacks";

/**
 * Any address no other route matches. Sitting under the staff layout, it shows the
 * not-found page with the sidebar and header still on screen, so there is a way on.
 * Signed-out visitors are sent to sign in first, like every staff page.
 */
export const Route = createFileRoute("/_staff/$")({ component: NotFoundPage });
