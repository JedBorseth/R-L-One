import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { readCookie, writeCookie } from "@/lib/cookies";
import { type NavSection, navRows } from "./nav";

/**
 * Which sidebar groups someone has opened or folded, by section label (and, for a sub-group,
 * `Section › Sub-group`). A cookie rather than local storage, so the server renders the
 * sidebar as they left it and nothing jumps on load.
 */
const NavFolds = Schema.Record(Schema.String, Schema.Boolean);
export type NavFolds = typeof NavFolds.Type;

const NAV_FOLDS_COOKIE = "rl-one-nav-folds";

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(NavFolds));

/** True for a group left open, false for one left folded; a group never touched is absent. */
export const readNavFolds = (): NavFolds =>
  Option.getOrElse(decode(readCookie(NAV_FOLDS_COOKIE)), () => ({}));

export const rememberNavFolds = (folds: NavFolds): void =>
  writeCookie(NAV_FOLDS_COOKIE, JSON.stringify(folds));

/** Overview, with the dashboard and pinned screens, is always open. */
export const sectionFolds = (section: Pick<NavSection, "label">): boolean =>
  section.label !== "Overview";

/** How a sub-group is remembered: by its section and its own label. */
export const subGroupFoldKey = (section: string, group: string): string => `${section} › ${group}`;

/** A group in the sidebar that folds: a section, or a sub-group inside one. */
export interface NavFold {
  readonly key: string;
  /** Open until someone folds it. */
  readonly startsOpen: boolean;
  /** For a sub-group, its section's key: it can only be seen while that is open. */
  readonly within?: string;
}

/** Every group that folds in the sidebar showing `sections`, sections first. */
export const navFolds = (sections: ReadonlyArray<NavSection>): ReadonlyArray<NavFold> =>
  sections.filter(sectionFolds).flatMap((section) => [
    { key: section.label, startsOpen: !section.startsFolded },
    ...navRows(section.items).flatMap((row) =>
      row._tag === "Group"
        ? [
            {
              key: subGroupFoldKey(section.label, row.group.label),
              startsOpen: false,
              within: section.label,
            },
          ]
        : [],
    ),
  ]);

export const isFoldOpen = (folds: NavFolds, fold: Pick<NavFold, "key" | "startsOpen">): boolean =>
  folds[fold.key] ?? fold.startsOpen;

/**
 * Whether anything in the sidebar can be seen open: a section, or a sub-group of an open
 * section (one left open inside a folded section is out of sight, so it doesn't count).
 */
export const anyFoldOpen = (folds: NavFolds, all: ReadonlyArray<NavFold>): boolean =>
  all.some(
    (fold) =>
      isFoldOpen(folds, fold) &&
      (fold.within === undefined ||
        isFoldOpen(
          folds,
          all.find((f) => f.key === fold.within) ?? { key: fold.within, startsOpen: true },
        )),
  );

/** `folds` with every group in `all` opened, or every one folded. */
export const setAllFolds = (
  folds: NavFolds,
  all: ReadonlyArray<NavFold>,
  open: boolean,
): NavFolds => ({
  ...folds,
  ...Object.fromEntries(all.map((fold) => [fold.key, open])),
});
