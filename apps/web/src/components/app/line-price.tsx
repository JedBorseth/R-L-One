import type { PriceCurrency } from "@rl-one/domain";
import { moneyIn } from "@/components/money-in";
import { usePriceUnits } from "@/hooks/use-price-units";
import { linePrice } from "@/lib/format";

/**
 * An order or invoice line's price as its unit is read: 3 decimals each, cents for the rest. In
 * another currency it says so, with what it is in Canadian dollars beside it.
 */
export function LinePrice({
  price,
  unitCode,
  charge = false,
  currency,
}: {
  readonly price: number | null;
  readonly unitCode: string;
  /** A charge is a sum of money, whatever its unit. */
  readonly charge?: boolean;
  /** The order's or invoice's, at its rate. */
  readonly currency: PriceCurrency;
}) {
  const { perValue } = usePriceUnits();
  return moneyIn(price, currency, (v) => linePrice(v, charge ? 0 : perValue(unitCode)));
}
