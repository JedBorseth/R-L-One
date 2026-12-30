import type { InvoiceLine, PriceCurrency } from "@rl-one/domain";
import { formatMoneyIn } from "@/lib/format";

/** A deposit an invoice takes off, among its lines to change: RL One works the amount out. */
export function DepositRow({
  line,
  amount,
  columns,
  currency,
}: {
  readonly line: InvoiceLine;
  readonly amount: number | null;
  /** How many columns the table has. */
  readonly columns: number;
  readonly currency: PriceCurrency;
}) {
  return (
    <tr className="border-t [&>td]:px-2 [&>td]:py-1.5">
      <td colSpan={columns - 1}>
        {line.description}
        <span className="text-muted-foreground ml-2 text-xs">Worked out from the deposit</span>
      </td>
      <td className="text-right tabular">{formatMoneyIn(amount, currency)}</td>
    </tr>
  );
}
