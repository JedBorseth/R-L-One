import { useRouter } from "@tanstack/react-router";
import type { CaptureResult, PostHog, PostHogConfig } from "posthog-js";
import { useEffect, useRef } from "react";
import { watchScreens } from "@/lib/arrival";
import type { SessionUser } from "@/server/session";

/**
 * Usage analytics in PostHog (docs/analytics.md): which screens staff open, what they click,
 * replays of their sessions, and the errors their browser hits. Production only: elsewhere the
 * session carries no key and none of this loads. The SDK is fetched on the first staff page,
 * so the sign-in page and the entry chunk never carry it.
 *
 * Nothing staff type or read leaves the browser: replays mask every piece of text, every input
 * and the attributes that hold words, and leave out pictures; clicks are recorded without their
 * text or attributes; and addresses lose their query string (which can hold a search). People
 * are known by their user id and roles, never by name or email.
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

/** Attributes that hold words or a record's name rather than how the page looks. */
const WORD_ATTRIBUTE =
  /^(title|alt|placeholder|label|value|content|download|srcdoc|aria-(label|description|roledescription|valuetext|placeholder)|data-(value|testid))$/;
const ADDRESS_ATTRIBUTE = /^(href|xlink:href|src|srcset|action|formaction)$/;

/**
 * What a replay keeps of an element's attribute. Text masking leaves attributes alone, and
 * labels, tooltips and links name customers and hold searches: words are starred out, and an
 * address keeps only its path (none of a mail or phone link).
 */
export const replayAttribute = (name: string, value: string): string => {
  const attribute = name.toLowerCase();
  if (WORD_ATTRIBUTE.test(attribute)) return "*".repeat(value.length);
  // "#icon" points inside the page.
  if (!ADDRESS_ATTRIBUTE.test(attribute) || value.startsWith("#")) return value;
  if (/^(?!https?:)[a-z][a-z0-9+.-]*:/i.test(value)) return "";
  return value.replace(/[?#].*$/s, "");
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
    maskAttributeFn: replayAttribute,
    // The page addresses a replay keeps go through this too.
    maskCapturedNetworkRequestFn: (request) => ({
      ...request,
      name: trimUrl(request.name) as string,
    }),
    recordHeaders: false,
    recordBody: false,
  },
  enable_recording_console_log: false,
  before_send: withoutQueryStrings,
  // RL One uses none of these. Never `advanced_disable_flags`: it also stops the project's
  // settings loading, and without them no session is ever replayed.
  advanced_disable_feature_flags: true,
  // Off here whatever the project's settings say: they would send whole addresses.
  capture_heatmaps: false,
  capture_performance: false,
  capture_dead_clicks: false,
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
 * counts a view each time they open a screen, with how they got there. `sectionOf` gives the
 * title of the sidebar entry an address is under; pass the same function every time.
 */
export function useAnalytics(
  user: SessionUser,
  sectionOf: (pathname: string) => string | undefined,
): void {
  const key = user.analyticsKey;
  const router = useRouter();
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
    return watchScreens(router, document, ({ routeId, pathname, via }) => {
      const view = { screen: screenOf(routeId), section: sectionOf(pathname), via };
      void load(key).then((posthog) => posthog.capture("$pageview", view));
    });
  }, [key, router, sectionOf]);
}

/** The searches counted when they find nothing. */
export type CountedSearch = "command menu" | "order items";

/**
 * Counts a search someone gives up on with nothing found: `foundNothing` was still so when the
 * search closed. Only which search it was is sent, never what was typed.
 */
export function useCountEmptySearch(search: CountedSearch, foundNothing: boolean): void {
  const last = useRef(false);
  useEffect(() => {
    last.current = foundNothing;
  }, [foundNothing]);
  useEffect(
    () => () => {
      if (!last.current) return;
      void client?.then((posthog) => posthog.capture("search_found_nothing", { search }));
    },
    [search],
  );
}
