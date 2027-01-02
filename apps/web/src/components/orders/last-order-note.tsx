import type { LastOrder } from "@rl-one/domain";
import { HistoryIcon } from "lucide-react";
import { OrderLink } from "@/components/links";
import { increasePctText } from "@/components/quotes/requote-reason";
import { usePriceUnits } from "@/hooks/use-price-units";
import { formatDate, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * When the customer last ordered the item, what they paid, and the customer price increases
 * since then with the price they add up to (docs/sales.md, "The last order and the increases
 * since"). `onUsePrice` offers that price for a line being entered, when the line is priced in
 * the same unit as the last order. Prices and increases are left out for staff who don't see
 * prices (the server sends none).
 */
export function LastOrderNote({
  lastOrder,
  link = false,
  priceUnitCode,
  onUsePrice,
  className,
}: {
  readonly lastOrder: LastOrder;
  /** Link the order number (not on an order being entered: it would leave the form). */
  readonly link?: boolean;
  /** The unit the line is priced in, to offer the price only when it compares. */
  readonly priceUnitCode?: string;
  readonly onUsePrice?: (price: number) => void;
  readonly className?: string;
}) {
  const { unitPrice } = usePriceUnits();
  const o = lastOrder;
  const unit = o.priceUnitCode;
  const order = link ? <OrderLink orderNo={o.orderNo} /> : <span>{o.orderNo}</span>;
  const raised = o.priceWithIncreases;
  return (
    <div
      role="note"
      aria-label="Last order"
      className={cn("text-muted-foreground flex items-start gap-2 text-xs", className)}
    >
      <HistoryIcon className="mt-px size-3.5 shrink-0" />
      <div className="space-y-0.5">
        <p>
          <span className="text-foreground">Last ordered {formatDate(o.orderDate)}</span> on order{" "}
          {order}: {formatInteger(o.quantity)}
          {o.price !== null && <> at {unitPrice(o.price, unit, o)}</>}
        </p>
        {o.price !== null &&
          (o.increasesSince.length === 0 ? (
            <p>No price increase since.</p>
          ) : (
            <p>
              Increases since:{" "}
              {o.increasesSince.map((i, n) => (
                <span key={i.id}>
                  {n > 0 && ", "}
                  {i.name} {increasePctText(i.pct)} ({formatDate(i.effectiveDate)})
                </span>
              ))}
              {raised !== null && (
                <>
                  {" "}
                  · <span className="text-foreground">{increasePctText(o.increasePct)}</span> in all
                  → <span className="text-foreground">{unitPrice(raised, unit, o)}</span>
                  {onUsePrice && priceUnitCode === unit && (
                    <>
                      {" "}
                      <button
                        type="button"
                        onClick={() => onUsePrice(raised)}
                        className="text-brand underline-offset-4 hover:underline"
                      >
                        Use {unitPrice(raised, unit, o)}
                      </button>
                    </>
                  )}
                </>
              )}
            </p>
          ))}
      </div>
    </div>
  );
}
