import type { ReactNode } from "react";

/**
 * What a cell holds, words by themselves in an element of their own: a table with no room for them
 * on one line then puts them on up to three (`fit.ts`), which a cell can't do to its own text.
 */
export const cellText = (held: ReactNode): ReactNode =>
  typeof held === "string" && held.trim() !== "" ? <span data-text="">{held}</span> : held;
