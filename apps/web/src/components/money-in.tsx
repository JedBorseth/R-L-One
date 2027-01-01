import type { ReactNode } from "react";
import { formatMoneyIn } from "@/lib/format";

/**
 * `formatMoneyIn` for a table's cell: the same words on one line, with the Canadian figure the last
 * thing to go when the table is too wide for the screen (`data-aside`, `data-table/fit.ts`). It is
 * in the cell's tooltip then.
 */
export const moneyIn = (...given: Parameters<typeof formatMoneyIn>): ReactNode =>
  moneyAside(formatMoneyIn(...given));

/** Money already in words ("$1,234.50 USD ($1,703.61 CAD)"), for a table's cell: see `moneyIn`. */
export const moneyAside = (words: string): ReactNode => {
  const [amount, inCad] = words.split(/ (?=\([^()]*\)$)/);
  if (inCad === undefined) return words;
  return (
    <>
      <span className="whitespace-nowrap">{amount}</span>{" "}
      <span data-aside="last" className="whitespace-nowrap">
        {inCad}
      </span>
    </>
  );
};
