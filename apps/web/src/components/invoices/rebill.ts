import type { InvoiceDetail } from "@rl-one/domain";
import { billedGoods } from "./document-totals";

/** A line of a manual invoice, as it starts when it bills again what a credit note credited. */
export interface RebilledLine {
  readonly description: string;
  readonly deliveryRef: string;
  readonly quantity: number;
  readonly price: number;
  readonly priceUnitCode: string;
  readonly costPrice: number | undefined;
  readonly incomeAccount: string;
}

/**
 * What a credit note credits, as lines to bill to the customer who should have been billed. The
 * parts and the order stay behind, being the wrong customer's, and so does the tax, which goes by
 * the new one. Empty when it credits tax alone, or for a reader who can't see prices.
 */
export const rebilledLines = (
  credit: Pick<InvoiceDetail, "lines" | "priceUnits">,
): ReadonlyArray<RebilledLine> =>
  credit.lines.flatMap((line) => {
    if (line.taxCredit || line.price === null || !line.goodsValue) return [];
    const perValue = credit.priceUnits.find((u) => u.code === line.priceUnitCode)?.perValue ?? 1;
    const priced = !line.isCharge || line.priceUnitCode === "EAC";
    const same =
      priced && billedGoods(line, line.quantity, line.price, perValue) === line.goodsValue;
    return [
      {
        description: line.description,
        deliveryRef: line.deliveryRef,
        incomeAccount: line.incomeAccount ?? "",
        // A line its quantity and price alone don't come to (a percentage on the price) goes over
        // as one amount, so the new invoice bills exactly what was credited.
        ...(same && line.plussagePct === 0 && line.discountPct === 0
          ? {
              quantity: line.quantity,
              price: line.price,
              priceUnitCode: line.priceUnitCode,
              costPrice: line.costPrice ?? undefined,
            }
          : { quantity: 1, price: line.goodsValue, priceUnitCode: "EAC", costPrice: undefined }),
      },
    ];
  });
