import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { readCookie, writeCookie } from "@/lib/cookies";
import { type NavItem, type NavSection, navSections } from "./nav";

/**
 * The screens someone has pinned to the top of the sidebar, by route, in the order they
 * pinned them. In a cookie, so the server renders the sidebar as they left it.
 */
const NavPins = Schema.Array(Schema.String);
export type NavPins = typeof NavPins.Type;

const NAV_PINS_COOKIE = "rl-one-nav-pins";

/** The section pinned screens join, after its first entry (the dashboard). */
export const PINNED_SECTION = "Overview";

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(NavPins));

export const readNavPins = (): NavPins =>
  Option.getOrElse(decode(readCookie(NAV_PINS_COOKIE)), () => []);

export const rememberNavPins = (pins: NavPins): void =>
  writeCookie(NAV_PINS_COOKIE, JSON.stringify(pins));

/** `pins` with `to` added at the end, or taken out if it is there. */
export const togglePin = (pins: NavPins, to: string): NavPins =>
  pins.includes(to) ? pins.filter((pin) => pin !== to) : [...pins, to];

/** Whether the sidebar offers to pin `item`: anything not already in the section pins go to. */
export const pinnable = ({ to }: Pick<NavItem, "to">): boolean =>
  !navSections.some((s) => s.label === PINNED_SECTION && s.items.some((i) => i.to === to));

/**
 * The sidebar's `sections` with each pinned screen moved out of its own section (and sub-group)
 * to just after the dashboard, in pin order. A pin for a screen this user can't open, or that
 * has since gone, is left out; a section left empty drops out.
 */
export const withPins = (
  sections: ReadonlyArray<NavSection>,
  pins: NavPins,
): ReadonlyArray<NavSection> => {
  const top = sections.find((s) => s.label === PINNED_SECTION);
  if (top === undefined) return sections;
  const candidates = sections.flatMap((s) => (s === top ? [] : s.items));
  const pinned = pins.flatMap((to) =>
    candidates.filter((item) => item.to === to).map(({ group: _, ...item }) => item),
  );
  if (pinned.length === 0) return sections;
  return sections
    .map((section) => ({
      ...section,
      items:
        section === top
          ? section.items.toSpliced(1, 0, ...pinned)
          : section.items.filter((item) => !pins.includes(item.to)),
    }))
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
