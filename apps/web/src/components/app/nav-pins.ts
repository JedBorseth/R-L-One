import { createIsomorphicFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type NavItem, type NavSection, navSections } from "./nav";

/**
 * The screens someone has pinned to the top of the sidebar, by route, in the order they
 * pinned them. A cookie rather than local storage, like the folded groups (`nav-folds.ts`),
 * so the server renders the sidebar as they left it and nothing jumps on load.
 */
const NavPins = Schema.Array(Schema.String);
export type NavPins = typeof NavPins.Type;

const NAV_PINS_COOKIE = "rl-one-nav-pins";
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

/** The section pinned screens join, after its first entry (the dashboard). */
export const PINNED_SECTION = "Overview";

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(NavPins));

const readCookie = createIsomorphicFn()
  .server(() => getCookie(NAV_PINS_COOKIE))
  .client(() => {
    const prefix = `${NAV_PINS_COOKIE}=`;
    const found = document.cookie.split("; ").find((part) => part.startsWith(prefix));
    return found && decodeURIComponent(found.slice(prefix.length));
  });

export const readNavPins = (): NavPins => Option.getOrElse(decode(readCookie()), () => []);

export const rememberNavPins = (pins: NavPins): void => {
  const value = encodeURIComponent(JSON.stringify(pins));
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API isn't in every browser staff use.
  document.cookie = `${NAV_PINS_COOKIE}=${value}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax`;
};

/** `pins` with `to` added at the end, or taken out if it is there. */
export const togglePin = (pins: NavPins, to: string): NavPins =>
  pins.includes(to) ? pins.filter((pin) => pin !== to) : [...pins, to];

/** Whether the sidebar offers to pin `item`: anything not already in the section pins go to. */
export const pinnable = ({ to }: Pick<NavItem, "to">): boolean =>
  !navSections.some((s) => s.label === PINNED_SECTION && s.items.some((i) => i.to === to));

/**
 * The sidebar's `sections` with each pinned screen moved out of its own section (and
 * sub-group) to just after the dashboard, in pin order. A pin for a screen that isn't in `sections` (one this user
 * can't open, or that has since gone) is left out; a group left empty drops out.
 */
export const withPins = (
  sections: ReadonlyArray<NavSection>,
  pins: NavPins,
): ReadonlyArray<NavSection> => {
  const top = sections.find((s) => s.label === PINNED_SECTION);
  if (top === undefined) return sections;
  const candidates = sections.flatMap((s) => (s === top ? [] : s.items));
  // Out of its sub-group too: at the top, each pinned screen is listed on its own.
  const pinned = pins.flatMap((to) =>
    candidates.filter((item) => item.to === to).map(({ group: _, ...item }) => item),
  );
  if (pinned.length === 0) return sections;
  const isPinned = (item: NavItem) => pinned.some((pin) => pin.to === item.to);
  return sections
    .map((section) =>
      section === top
        ? {
            ...section,
            items: [...section.items.slice(0, 1), ...pinned, ...section.items.slice(1)],
          }
        : { ...section, items: section.items.filter((item) => !isPinned(item)) },
    )
    .filter((section) => section.items.length > 0);
};

/**
 * The sidebar's `sections` (after `withPins`) without the screens that are tabs of another page
 * (`NavItem.tabOf`), which the sidebar lists as that page: only a pinned one stays, at the top.
 */
export const withoutTabs = (sections: ReadonlyArray<NavSection>): ReadonlyArray<NavSection> =>
  sections
    .map((section) =>
      section.label === PINNED_SECTION
        ? section
        : { ...section, items: section.items.filter((item) => item.tabOf === undefined) },
    )
    .filter((section) => section.items.length > 0);

/**
 * The entry the sidebar shows as open for `active` (the screen's own entry): the page it is a
 * tab of, unless the screen itself is pinned.
 */
export const sidebarActiveTo = (
  active: Pick<NavItem, "to" | "tabOf"> | undefined,
  pins: NavPins,
): string | undefined =>
  active?.tabOf !== undefined && !pins.includes(active.to) ? active.tabOf : active?.to;
