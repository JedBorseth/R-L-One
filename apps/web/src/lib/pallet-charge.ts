import { palletEstimate, type SalesOrderLine } from "@rl-one/domain";
import { formatInteger, formatMoneyIn } from "@/lib/format";

/**
 * The pallet charge in words (docs/quoting.md, "The pallet charge"). Each pallet is charged on
 * its own: an estimate until the goods ship, then the pallets each despatch really used.
 */

export const countPallets = (n: number) => `${formatInteger(n)} ${n === 1 ? "pallet" : "pallets"}`;

/** "$10.00 a pallet" ("$10.00 USD a pallet"), "Free", or "No pallet charge". */
export const palletPriceText = (price: number | null, currencyCode = "CAD") =>
  price === null
    ? "No pallet charge"
    : price === 0
      ? "Free"
      : `${formatMoneyIn(price, currencyCode)} a pallet`;

/** "3 pallets × $10.00": what an estimate is worked out from. */
export const palletSumText = (pallets: number, price: number, currencyCode = "CAD") =>
  `${countPallets(pallets)} × ${formatMoneyIn(price, currencyCode)}`;

/** A price per pallet as typed: null when blank (no charge), undefined when it isn't one. */
export const readPalletPrice = (text: string): number | null | undefined => {
  const clean = text.replace(/[$,\s]/g, "");
  if (clean === "") return null;
  const n = Number(clean);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined;
};

/** The lines of an order that charge for pallets, each with its estimate. */
export const palletLines = <
  L extends Pick<SalesOrderLine, "quantity" | "palletPrice" | "palletQty" | "orderType">,
>(
  lines: ReadonlyArray<L>,
) =>
  lines.flatMap((line) => {
    const estimate = palletEstimate(line);
    return estimate === null ? [] : [{ line, estimate }];
  });
