import { useAtomSet } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { useEffect } from "react";
import { registerServiceWorker, subscriptionToRefresh } from "@/lib/push";
import { getPushSetupLookup, subscribePushMutation } from "@/rpc/notifications";

/**
 * RL One as an installed app with push notifications (docs/notifications.md), for every staff
 * page: registers the service worker once the page has loaded, opens the page a clicked
 * notification points at, and, where notifications are on, sends this browser's subscription
 * again so it keeps reaching whoever is signed in here.
 */
export function usePwa(active: boolean) {
  const navigate = useNavigate();
  const getSetup = useAtomSet(getPushSetupLookup, { mode: "promiseExit" });
  const subscribe = useAtomSet(subscribePushMutation, { mode: "promiseExit" });

  useEffect(() => {
    if (!active || !("serviceWorker" in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; url?: unknown } | null;
      if (
        data?.type === "rl-one:open" &&
        typeof data.url === "string" &&
        data.url.startsWith("/")
      ) {
        void navigate({ href: data.url });
      }
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [active, navigate]);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const start = async () => {
      await registerServiceWorker();
      if (cancelled || typeof Notification === "undefined") return;
      if (Notification.permission !== "granted") return;
      const setup = await getSetup({ payload: undefined });
      if (cancelled || Exit.isFailure(setup)) return;
      const subscription = await subscriptionToRefresh(setup.value.publicKey);
      if (cancelled || !subscription) return;
      await subscribe({ payload: subscription });
    };
    const id = window.setTimeout(() => void start().catch(() => {}), 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(id);
    };
  }, [active, getSetup, subscribe]);
}
