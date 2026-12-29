import { usePriceUnits } from "@/hooks/use-price-units";
import { linePrice } from "@/lib/format";

/** An order or invoice line's price as its unit is read: 3 decimals each, cents for the rest. */
export function LinePrice({
  price,
  unitCode,
  charge = false,
}: {
  readonly price: number | null;
  readonly unitCode: string;
  /** A charge is a sum of money, whatever its unit. */
  readonly charge?: boolean;
}) {
  const { perValue } = usePriceUnits();
  return linePrice(price, charge ? 0 : perValue(unitCode));
}
