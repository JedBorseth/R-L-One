import { useAtomValue } from "@effect/atom-react";
import { type PriceCurrency, priceUnitOf, type ReferenceCode } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo } from "react";
import { formatInteger, formatMoneyIn, linePrice } from "@/lib/format";
import { priceUnitsAtom } from "@/rpc/invoices";

/** The units every install has, for the moment before the list has loaded. */
const BUILT_IN: Readonly<Record<string, number>> = { EAC: 1, HUN: 100, THO: 1000, LOT: 0 };

/**
 * What a price unit means, as the server reads it (`priceUnitOf`, `unit_per`):
 * the quantity one price covers, 1,000 for a price per thousand, or 0 for a lot price, one
 * sum for the whole line. An unknown unit counts as each.
 */
export interface PriceUnits {
  readonly perValue: (code: string) => number;
  readonly isLot: (code: string) => boolean;
  /** "ea", "/ 1,000", "lot". */
  readonly label: (code: string) => string;
  /**
   * "$1.500 ea", "$1,500.00 / 1,000", "$800.00 lot"; for a price in another `currency`, with what
   * it is in Canadian dollars: "$1.500 USD ($2.070 CAD) ea".
   */
  readonly unitPrice: (value: number, code: string, currency: PriceCurrency) => string;
}

export const priceUnitsFrom = (units: ReadonlyArray<ReferenceCode>): PriceUnits => {
  const perValue = (code: string) => {
    const unit = units.find((u) => u.code === code);
    const per = unit && priceUnitOf(unit).perValue;
    if (per !== undefined) return per;
    return units.length === 0 ? (BUILT_IN[code] ?? 1) : 1;
  };
  const label = (code: string) => {
    const per = perValue(code);
    return per === 0 ? "lot" : per === 1 ? "ea" : `/ ${formatInteger(per)}`;
  };
  return {
    perValue,
    isLot: (code) => perValue(code) === 0,
    label,
    unitPrice: (value, code, currency) =>
      `${formatMoneyIn(value, currency, (v) => `$${linePrice(v, perValue(code))}`)} ${label(code)}`,
  };
};

/** The price units, from the list the app already loads for invoice lines. */
export function usePriceUnits(): PriceUnits {
  const result = useAtomValue(priceUnitsAtom);
  const units = AsyncResult.isSuccess(result) ? result.value : null;
  return useMemo(() => priceUnitsFrom(units ?? []), [units]);
}
