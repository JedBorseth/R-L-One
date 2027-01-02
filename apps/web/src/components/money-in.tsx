import type { ReactNode } from "react";
import { formatMoneyIn } from "@/lib/format";

/**
 * `formatMoneyIn` for a table's cell: the Canadian figure is the last thing to go when there is no
 * room (`data-aside`, `data-table/fit.ts`).
 */
export const moneyIn = (...given: Parameters<typeof formatMoneyIn>): ReactNode =>
  moneyAside(formatMoneyIn(...given));

/** `moneyIn` of money already in words. */
export const moneyAside = (words: string): ReactNode => {
  const [, amount, inCad, unit] = /^(.*?) (\([^()]*\))( \S+)?$/.exec(words) ?? [];
  if (inCad === undefined) return words;
  return (
    <>
      <span className="whitespace-nowrap">{amount}</span>{" "}
      <span data-aside="last" className="whitespace-nowrap">
        {inCad}
      </span>
      {unit}
    </>
  );
};
