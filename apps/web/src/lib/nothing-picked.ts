/**
 * The value of the row for nothing that `Select` adds with `none`: Radix keeps "" for nothing picked.
 * Long and like nothing else, because many lists have a "None" row of their own, with a value of
 * their own ("__none"), which has to reach their screen as it is.
 */
export const NOTHING = "rl-one:nothing-picked";

/** What a list's screen is told when `value` is picked: "" for the row `none` added. */
export const pickedValue = (value: string, none: string | undefined): string =>
  none !== undefined && value === NOTHING ? "" : value;
