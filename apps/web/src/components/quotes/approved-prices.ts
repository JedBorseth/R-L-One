import { useAtomValue } from "@effect/atom-react";
import { itemNumber, orderedVersion, type Quote, type SpecDetail } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo } from "react";
import { approvedPrices } from "@/components/specs/pdf/item-prices";
import { useAccess } from "@/lib/access";
import { queryIf } from "@/rpc/allowed";
import { orderedSpecAtom } from "@/rpc/specs";

/** What an item sells at today, beside the prices of a quote that rebuilds it. */
export interface ApprovedPrices {
  /** The item's number, with its version. */
  readonly item: string;
  /** Canadian dollars per piece, as the quote's are. */
  readonly prices: ReadonlyArray<{ readonly quantity: number; readonly unitPrice: number }>;
  /** The first date an approved increase changes one of them; null with none waiting. */
  readonly risesOn: string | null;
}

/** The approved prices of `spec`; null when it has none. */
export const approvedPricesOf = (
  spec: Pick<SpecDetail, "specNo" | "versionNo" | "versions" | "qtyBreaks">,
): ApprovedPrices | null => {
  if (orderedVersion(spec.versions) !== spec.versionNo) return null;
  // The item's own Canadian prices, which are what applying the quote would replace.
  const { now, later } = approvedPrices({ qtyBreaks: spec.qtyBreaks, usdPrices: null });
  const prices = now.flatMap(({ quantity, cad }) =>
    cad === null ? [] : [{ quantity, unitPrice: cad }],
  );
  return prices.length === 0
    ? null
    : {
        item: itemNumber(spec.specNo, spec.versionNo),
        prices,
        risesOn: later[0]?.[0] ?? null,
      };
};

/** The approved prices of the item `quote` rebuilds, until the quote is applied to it. */
export function useApprovedPrices(quote: Pick<Quote, "rebuild" | "specNo">): ApprovedPrices | null {
  const { can, canCall } = useAccess();
  const itemNo = quote.specNo === null ? (quote.rebuild?.specNo ?? null) : null;
  const result = useAtomValue(
    queryIf(itemNo !== null && can("prices.view") && canCall("getSpec"), () =>
      orderedSpecAtom(itemNo ?? ""),
    ),
  );
  const spec = AsyncResult.isSuccess(result) ? result.value : null;
  return useMemo(() => (spec === null ? null : approvedPricesOf(spec)), [spec]);
}
