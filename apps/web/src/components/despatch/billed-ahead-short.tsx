import { formatNumber } from "@/lib/format";

/**
 * A line invoiced ahead and closed short leaves the customer billed for what never ships. Accounts
 * then find it under Billed, not shipped.
 */
export function BilledAheadShort({
  billedAhead,
  shipping,
}: {
  readonly billedAhead: number;
  readonly shipping: number;
}) {
  const over = Math.round((billedAhead - shipping) * 100) / 100;
  if (!(over > 0)) return null;
  return (
    <p role="note" className="text-warning-ink mt-1 text-xs text-pretty">
      {formatNumber(over)} of these are invoiced already. Accounts are asked to credit them.
    </p>
  );
}
