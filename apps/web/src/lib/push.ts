/**
 * Push notifications in this browser (docs/notifications.md): the service worker
 * (`public/sw.js`), and subscribing it with RL One's public key. The server keeps each
 * browser's subscription and pushes to it when its owner is notified.
 */

/** The subscription the server needs: where to push, and the browser's key and secret. */
export interface BrowserSubscription {
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
  readonly device: string;
}

/** Where push stands in this browser. */
export type PushAvailability =
  /** Push works here. */
  | "available"
  /** An iPhone or iPad, where push needs RL One added to the Home Screen first. */
  | "install-first"
  /** This browser can't take push notifications. */
  | "unsupported";

const isBrowser = () => typeof window !== "undefined" && typeof navigator !== "undefined";

const isIos = () =>
  isBrowser() &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    // iPadOS asks for desktop sites and says it is a Mac with a touch screen.
    (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1));

/** True when RL One runs as an installed app rather than in a browser tab. */
export const isInstalledApp = () =>
  isBrowser() &&
  (window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { readonly standalone?: boolean }).standalone === true);

export const pushAvailability = (): PushAvailability => {
  if (!isBrowser()) return "unsupported";
  const supported =
    "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (isIos() && !isInstalledApp()) return "install-first";
  return supported ? "available" : "unsupported";
};

/** What the device is, for the server's list: "Chrome on Windows". */
export const deviceName = (): string => {
  if (!isBrowser()) return "";
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Browser";
  const os = /iPhone|iPad|iPod/.test(ua)
    ? "iPhone/iPad"
    : /Android/.test(ua)
      ? "Android"
      : /Windows/.test(ua)
        ? "Windows"
        : /Mac OS X/.test(ua)
          ? "Mac"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return (os ? `${browser} on ${os}` : browser).slice(0, 100);
};

const toBase64url = (buffer: ArrayBuffer | null): string => {
  if (!buffer) return "";
  let binary = "";
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const fromBase64url = (text: string): Uint8Array<ArrayBuffer> => {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
};

const describe = (subscription: PushSubscription): BrowserSubscription => ({
  endpoint: subscription.endpoint,
  p256dh: toBase64url(subscription.getKey("p256dh")),
  auth: toBase64url(subscription.getKey("auth")),
  device: deviceName(),
});

let registering: Promise<ServiceWorkerRegistration | undefined> | undefined;

/**
 * Registers the service worker (once per page), which shows pushed notifications and makes
 * RL One installable. Undefined where there are no service workers.
 */
export const registerServiceWorker = (): Promise<ServiceWorkerRegistration | undefined> => {
  if (!isBrowser() || !("serviceWorker" in navigator)) return Promise.resolve(undefined);
  registering ??= navigator.serviceWorker
    .register("/sw.js", { scope: "/" })
    .then(() => navigator.serviceWorker.ready)
    .catch((error: unknown) => {
      console.warn("RL One's service worker didn't register", error);
      registering = undefined;
      return undefined;
    });
  return registering;
};

/** This browser's push subscription, if it has one. */
export const currentSubscription = async (): Promise<PushSubscription | null> => {
  if (pushAvailability() !== "available") return null;
  const registration = await registerServiceWorker();
  return (await registration?.pushManager.getSubscription()) ?? null;
};

/** True when `subscription` was made with `publicKey`, so RL One's pushes reach it. */
const madeWith = (subscription: PushSubscription, publicKey: string) => {
  const key = subscription.options.applicationServerKey;
  return key !== null && toBase64url(key) === publicKey;
};

/**
 * Asks for permission (the browser's own prompt) and subscribes this browser with RL One's
 * public key. A subscription made with another key (a new database) is replaced. Returns what
 * the server needs, or why it didn't happen.
 */
export const subscribeBrowser = async (
  publicKey: string,
): Promise<
  | { readonly ok: true; readonly subscription: BrowserSubscription }
  | { readonly ok: false; readonly message: string }
> => {
  if (pushAvailability() !== "available") {
    return { ok: false, message: "This browser can't show notifications from RL One." };
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return {
      ok: false,
      message:
        permission === "denied"
          ? "Notifications are blocked for RL One. Allow them in the browser's site settings, then try again."
          : "Notifications weren't allowed.",
    };
  }
  const registration = await registerServiceWorker();
  if (!registration) return { ok: false, message: "RL One's service worker didn't start." };
  const existing = await registration.pushManager.getSubscription();
  if (existing && madeWith(existing, publicKey)) {
    return { ok: true, subscription: describe(existing) };
  }
  await existing?.unsubscribe();
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: fromBase64url(publicKey),
  });
  return { ok: true, subscription: describe(subscription) };
};

/** Unsubscribes this browser; returns the endpoint it had, for the server to forget. */
export const unsubscribeBrowser = async (): Promise<string | null> => {
  const subscription = await currentSubscription();
  if (!subscription) return null;
  await subscription.unsubscribe();
  return subscription.endpoint;
};

/**
 * The subscription to send the server again when the page opens, so a browser that has
 * notifications on keeps getting them for whoever is signed in (and after the server's key
 * changes, once resubscribed). Null when notifications aren't on here.
 */
export const subscriptionToRefresh = async (
  publicKey: string,
): Promise<BrowserSubscription | null> => {
  if (pushAvailability() !== "available" || Notification.permission !== "granted") return null;
  const subscription = await currentSubscription();
  if (!subscription) return null;
  if (madeWith(subscription, publicKey)) return describe(subscription);
  const result = await subscribeBrowser(publicKey);
  return result.ok ? result.subscription : null;
};

/** Shows `count` on the installed app's icon, where the system allows it. */
export const setAppBadge = (count: number) => {
  if (!isBrowser()) return;
  const nav = navigator as Navigator & {
    setAppBadge?: (count?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  const done = count > 0 ? nav.setAppBadge?.(count) : nav.clearAppBadge?.();
  done?.catch(() => {});
};
