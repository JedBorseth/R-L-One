/** One thing for a list (a tab, a column, a menu's row), or nothing where it isn't shown. */
export const shownIf = <T>(shown: boolean, item: T): ReadonlyArray<T> => (shown ? [item] : []);
