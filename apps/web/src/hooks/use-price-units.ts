import { useAtomValue } from "@effect/atom-react";
import type { ReferenceCode } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo } from "react";
import { formatInteger, linePrice } from "@/lib/format";
import { priceUnitsAtom } from "@/rpc/invoices";

/** The units every install has, for the moment before the list has loaded. */
const BUILT_IN: Readonly<Record<string, number>> = { EAC: 1, HUN: 100, THO: 1000, LOT: 0 };

/**
 * What a price unit means, read from its `perValue` as the server reads it (`priced_value`):
 * the quantity one price covers, 1,000 for a price per thousand, or 0 for a lot price, one
 * sum for the whole line. An unknown unit counts as each.
 */
export interface PriceUnits {
  readonly perValue: (code: string) => number;
  readonly isLot: (code: string) => boolean;
  /** "ea", "/ 1,000", "lot". */
  readonly label: (code: string) => string;
  /** "$1.500 ea", "$1,500.00 / 1,000", "$800.00 lot". */
  readonly unitPrice: (value: number, code: string) => string;
}

export const priceUnitsFrom = (units: ReadonlyArray<ReferenceCode>): PriceUnits => {
  const perValue = (code: string) => {
    const per = units.find((u) => u.code === code)?.attributes.perValue;
    if (typeof per === "number") return per;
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
    unitPrice: (value, code) => `$${linePrice(value, perValue(code))} ${label(code)}`,
  };
};

/** The price units, from the list the app already loads for invoice lines. */
export function usePriceUnits(): PriceUnits {
  const result = useAtomValue(priceUnitsAtom);
  const units = AsyncResult.isSuccess(result) ? result.value : null;
  return useMemo(() => priceUnitsFrom(units ?? []), [units]);
}
