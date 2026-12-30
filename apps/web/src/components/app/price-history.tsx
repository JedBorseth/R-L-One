import type { LastPriced, SpecPriceHistoryRow } from "@rl-one/domain";
import { HistoryIcon } from "lucide-react";
import { Panel } from "@/components/app/page";
import { increasePctText } from "@/components/quotes/requote-dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { type PriceUnits, usePriceUnits } from "@/hooks/use-price-units";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger, linePrice } from "@/lib/format";

/** "$14.689 ea", or "$9.500 USD ea" for a USD price: a USD price is never converted. */
const quotedPrice = (units: PriceUnits, value: number, unitCode: string, currency: string) =>
  `$${linePrice(value, units.perValue(unitCode))}${currency === "CAD" ? "" : ` ${currency}`} ${units.label(unitCode)}`;

/**
 * The prices an item or an old quote was given at, by date and quantity (old quote letters' dated
 * prices, the quotes sent from RL One and customer price increases), with a note of the latest
 * date and the customer's price increases since, so staff can tell the customer what the price is now. Shown only
 * when the item has a history; prices are left out for staff who don't see prices (the
 * server sends none).
 */
export function PriceHistoryPanel({
  of,
}: {
  readonly of: {
    readonly priceHistory: ReadonlyArray<SpecPriceHistoryRow>;
    readonly lastPriced: LastPriced | null;
  };
}) {
  const { can } = useAccess();
  const units = usePriceUnits();
  if (of.priceHistory.length === 0) return null;
  const showPrices = can("prices.view");
  // Newest first on screen; the server sends them oldest first.
  const rows = [...of.priceHistory].reverse();
  return (
    <Panel
      title="Price history"
      description="Prices given in quotes and price letters, by date and quantity"
    >
      {of.lastPriced && (
        <LastPricedNote lastPriced={of.lastPriced} units={units} showPrices={showPrices} />
      )}
      <div className="overflow-hidden rounded-lg border">
        <Table aria-label="Price history">
          <TableHeader className="bg-muted/40">
            <TableRow>
              <TableHead className="h-8 px-3 text-xs">Date</TableHead>
              <TableHead className="h-8 px-3 text-right text-xs">Quantity</TableHead>
              {showPrices && <TableHead className="h-8 px-3 text-right text-xs">Price</TableHead>}
              {showPrices && (
                <TableHead className="h-8 px-3 text-right text-xs">Increase</TableHead>
              )}
              <TableHead className="h-8 px-3 text-xs">Source</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="tabular">
            {rows.map((r) => (
              <TableRow key={`${r.pricedOn}-${r.quantity}-${r.currencyCode}`}>
                <TableCell className="px-3">{formatDate(r.pricedOn)}</TableCell>
                <TableCell className="px-3 text-right">{formatInteger(r.quantity)}</TableCell>
                {showPrices && (
                  <TableCell className="px-3 text-right font-medium">
                    {r.price !== null
                      ? quotedPrice(units, r.price, r.priceUnitCode, r.currencyCode)
                      : "—"}
                  </TableCell>
                )}
                {showPrices && (
                  <TableCell className="text-muted-foreground px-3 text-right">
                    {r.increasePct !== null ? increasePctText(r.increasePct) : "—"}
                  </TableCell>
                )}
                <TableCell
                  className="text-muted-foreground max-w-48 truncate px-3"
                  title={r.source || undefined}
                >
                  {r.source || "—"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Panel>
  );
}

/**
 * "Last priced 11/01/26 · 2 increases since (+8.2%) → $19.226 ea at 50", or "· no increase
 * since", as the last-order note does for orders.
 */
function LastPricedNote({
  lastPriced,
  units,
  showPrices,
}: {
  readonly lastPriced: LastPriced;
  readonly units: PriceUnits;
  readonly showPrices: boolean;
}) {
  const p = lastPriced;
  const count = p.increasesSince.length;
  const raised = p.breaks.filter((b) => b.priceWithIncreases !== null);
  return (
    <div
      role="note"
      aria-label="Last priced"
      className="text-muted-foreground mb-3 flex items-start gap-2 text-xs"
    >
      <HistoryIcon className="mt-px size-3.5 shrink-0" />
      <p>
        <span className="text-foreground">Last priced {formatDate(p.pricedOn)}</span>
        {showPrices &&
          (count === 0 ? (
            <> · no increase since</>
          ) : (
            <>
              {" "}
              · {count} {count === 1 ? "increase" : "increases"} since (
              <span
                className="text-foreground"
                title={p.increasesSince
                  .map(
                    (i) => `${i.name} ${increasePctText(i.pct)} (${formatDate(i.effectiveDate)})`,
                  )
                  .join(", ")}
              >
                {increasePctText(p.increasePct)}
              </span>
              )
              {raised.length > 0 && (
                <>
                  {" → "}
                  {raised.map((b, n) => (
                    <span key={`${b.quantity}-${b.currencyCode}`}>
                      {n > 0 && ", "}
                      <span className="text-foreground">
                        {quotedPrice(units, b.priceWithIncreases!, b.priceUnitCode, b.currencyCode)}
                      </span>{" "}
                      at {formatInteger(b.quantity)}
                    </span>
                  ))}
                </>
              )}
            </>
          ))}
      </p>
    </div>
  );
}
