import { useRouterState } from "@tanstack/react-router";
import type { CaptureResult, PostHog, PostHogConfig } from "posthog-js";
import { useEffect } from "react";
import type { SessionUser } from "@/server/session";

/**
 * Usage analytics in PostHog (docs/analytics.md): which screens staff open, what they click,
 * replays of their sessions, and the errors their browser hits. Production only: elsewhere the
 * session carries no key and none of this loads. The SDK is fetched on the first staff page,
 * so the sign-in page and the entry chunk never carry it.
 *
 * Nothing staff type or read leaves the browser: replays mask every piece of text and every
 * input and leave out pictures, clicks are recorded without their text or attributes, and
 * addresses lose their query string (which can hold a search). People are known by their user
 * id and roles, never by name or email.
 */

/** Properties that hold an address, which {@link withoutQueryStrings} trims. */
const URL_PROPERTIES = [
  "$current_url",
  "$referrer",
  "$initial_current_url",
  "$initial_referrer",
  "$session_entry_url",
  "$session_entry_referrer",
  "$prev_pageview_url",
] as const;

const trimUrl = (value: unknown): unknown => {
  if (typeof value !== "string" || !URL.canParse(value)) return value;
  const url = new URL(value);
  return `${url.origin}${url.pathname}`;
};

const trimUrls = (properties: Record<string, unknown> | undefined) => {
  if (!properties) return;
  for (const key of URL_PROPERTIES) {
    if (key in properties) properties[key] = trimUrl(properties[key]);
  }
};

/**
 * `before_send`: drops the query string and fragment from every address an event carries,
 * including the ones PostHog keeps on the person, since a list's search box puts what was typed
 * there.
 */
export const withoutQueryStrings = (event: CaptureResult | null): CaptureResult | null => {
  if (!event) return event;
  trimUrls(event.properties);
  trimUrls(event.$set);
  trimUrls(event.$set_once);
  return event;
};

/**
 * The screen a route is, as its path pattern without the staff layout: `/orders/$orderNo`
 * for every order, so a screen's use adds up across its records.
 */
export const screenOf = (routeId: string | undefined): string | undefined =>
  routeId?.replace(/^\/_staff(?=\/|$)/, "") || undefined;

const config = (): Partial<PostHogConfig> => ({
  api_host: "/ingest",
  ui_host: "https://us.posthog.com",
  defaults: "2026-08-30",
  person_profiles: "identified_only",
  // Sent by `useAnalytics` instead, with the screen's pattern and name.
  capture_pageview: false,
  capture_pageleave: true,
  autocapture: true,
  mask_all_text: true,
  mask_all_element_attributes: true,
  capture_exceptions: true,
  session_recording: {
    maskAllInputs: true,
    maskTextSelector: "*",
    blockSelector: "img, canvas, video, iframe, object, embed",
  },
  enable_recording_console_log: false,
  before_send: withoutQueryStrings,
  // RL One uses none of these.
  advanced_disable_flags: true,
  disable_surveys: true,
  disable_product_tours: true,
  disable_conversations: true,
  disable_web_experiments: true,
});

let client: Promise<PostHog> | undefined;

const load = (key: string): Promise<PostHog> => {
  client ??= import("posthog-js").then(({ default: posthog }) => {
    posthog.init(key, config());
    return posthog;
  });
  return client;
};

/** Forgets who was signed in, so the next person on this browser starts afresh. */
export const resetAnalytics = async (): Promise<void> => {
  (await client)?.reset();
};

/**
 * Starts analytics for the signed-in member of staff, where this deploy records usage, and
 * counts a view each time they open a screen. `section` is the sidebar entry the screen is
 * under, by its title.
 */
export function useAnalytics(user: SessionUser, section: string | undefined): void {
  const key = user.analyticsKey;
  const routeId = useRouterState({ select: (s) => s.matches.at(-1)?.routeId });
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const roles = user.roles.join(",");
  const previewRole = user.previewRole;

  useEffect(() => {
    if (!key) return;
    void load(key).then((posthog) => {
      posthog.identify(user.id, { roles });
      // While an admin previews a role, what they do is tagged with it.
      posthog.register({ preview_role: previewRole ?? null });
    });
  }, [key, user.id, roles, previewRole]);

  useEffect(() => {
    if (!key) return;
    const screen = screenOf(routeId);
    void load(key).then((posthog) => posthog.capture("$pageview", { screen, section }));
  }, [key, routeId, pathname, section]);
}
