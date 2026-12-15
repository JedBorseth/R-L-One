/**
 * Where a form starts from the signed-in user's preferences (Setup › Users and roles ›
 * Preferences, OrderlineBOX `UTLm001`), worked out without React so it can be tested.
 */

/** The parts of a reference code these defaults read. */
export interface CodeLike {
  readonly code: string;
  readonly active: boolean;
  readonly attributes: { readonly [key: string]: unknown };
}

const activeCode = (codes: ReadonlyArray<CodeLike>, code: unknown): string | undefined =>
  typeof code === "string" && codes.some((c) => c.active && c.code === code) ? code : undefined;

/**
 * The stock location a field that puts stock somewhere starts at: the user's own default
 * location, else the default cost centre's (OrderlineBOX `WIPm001`), else none (the screen's
 * own behaviour, which is the main warehouse). Only an active location counts.
 */
export const defaultLocationFor = (
  mine: string | null | undefined,
  costCentres: ReadonlyArray<CodeLike>,
  locations: ReadonlyArray<CodeLike>,
): string | undefined => {
  const own = activeCode(locations, mine);
  if (own !== undefined) return own;
  const centre = costCentres.find((c) => c.active && c.attributes.isDefault === true);
  return activeCode(locations, centre?.attributes.locationCode);
};

/** The sales coordinator a new record starts with: the user's own, when it is still active. */
export const defaultCoordinatorFor = (
  mine: string | null | undefined,
  coordinators: ReadonlyArray<CodeLike>,
): string | undefined => activeCode(coordinators, mine);
