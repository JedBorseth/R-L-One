import type { PriceCurrency } from "@rl-one/domain";
import { formatMoneyIn } from "@/lib/format";

/**
 * An amount in its currency, with the Canadian one under it where the cell is too narrow for
 * both: each breaks as a whole, so a US$ amount doesn't squeeze the columns beside it.
 */
export function StackedMoney({
  value,
  currency,
}: {
  readonly value: number;
  readonly currency: PriceCurrency;
}) {
  const [amount, inCad] = formatMoneyIn(value, currency).split(/ (?=\()/);
  return (
    <>
      <span className="whitespace-nowrap">{amount}</span>
      {inCad !== undefined && (
        <>
          {" "}
          <span className="whitespace-nowrap">{inCad}</span>
        </>
      )}
    </>
  );
}
