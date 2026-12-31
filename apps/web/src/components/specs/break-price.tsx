import type { BeforeIncrease, SpecDetail, SpecQtyBreak } from "@rl-one/domain";
import { PinIcon } from "lucide-react";
import { type Column, DataTable } from "@/components/data-table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAccess } from "@/lib/access";
import {
  formatDate,
  each as formatEach,
  formatExchangeRate,
  formatInteger,
  formatMoney,
  formatNumber,
} from "@/lib/format";

/** A break's price per piece as its item is sold: each, or per 1,000. */
const breakPriceText = (priceEach: number | null, priceUnitCode: string) =>
  priceEach === null
    ? "—"
    : priceUnitCode === "THO"
      ? formatMoney(priceEach * 1000)
      : `$${formatEach(priceEach)}`;

/**
 * An item's own price at a break today, with a pin when a recost keeps it. While an approved
 * increase waits for its date, the raised price is under it with that date.
 */
export function BreakPrice({
  of,
  priceUnitCode,
}: {
  readonly of: SpecQtyBreak;
  readonly priceUnitCode: string;
}) {
  const waiting = of.beforeIncrease;
  return (
    <>
      <span className="inline-flex items-center gap-1.5">
        {of.priceFixed && (
          <Tooltip>
            <TooltipTrigger asChild>
              <PinIcon className="text-muted-foreground size-3" aria-label="Fixed price" />
            </TooltipTrigger>
            <TooltipContent>Fixed: a recost keeps this price</TooltipContent>
          </Tooltip>
        )}
        {breakPriceText(waiting ? waiting.priceEach : of.priceEach, priceUnitCode)}
      </span>
      {waiting && (
        <span className="text-muted-foreground block text-xs font-normal whitespace-nowrap">
          {breakPriceText(of.priceEach, priceUnitCode)} from {formatDate(waiting.until)}
        </span>
      )}
    </>
  );
}

/** Said where prices are edited while a raised one waits for its increase's date. */
export function RaisedPricesNote({
  prices,
}: {
  readonly prices: ReadonlyArray<{ readonly beforeIncrease: BeforeIncrease | null }>;
}) {
  const from = prices.flatMap((p) => p.beforeIncrease?.until ?? []).sort();
  if (from.length === 0) return null;
  return (
    <p className="text-muted-foreground text-sm">
      An approved increase starts {formatDate(from[0])}: these are the prices after it. A price you
      change here applies at once, not on that date.
    </p>
  );
}

/**
 * The price breaks of an item whose customer isn't billed in Canadian dollars. The item's own
 * costs, prices and minimums are Canadian, and say so; for a US dollar customer a column beside
 * them has what an order for that quantity is priced at (`SpecDetail.usdPrices`).
 */
export function ForeignQtyBreaks({ spec }: { readonly spec: SpecDetail }) {
  const { can } = useAccess();
  const { priceUnitCode, usdPrices } = spec;
  const showCosts = can("costs.view");
  const showMarkup = showCosts || can("margins.view");
  const showPrices = can("prices.view");
  const unit = priceUnitCode === "THO" ? "/ 1,000" : "each";
  const usd = new Map(usdPrices?.breaks.map((b) => [b.seq, b]));
  const notes = usdPrices?.breaks ?? [];

  const columns: ReadonlyArray<Column<SpecQtyBreak>> = [
    { header: "Quantity", cell: (b) => `${formatInteger(b.quantity)}+` },
    ...(showCosts
      ? [
          {
            header: "Cost / 1,000 (CAD)",
            cell: (b: SpecQtyBreak) => formatMoney(b.totalCostPer1000),
            numeric: true,
            priority: 1 as const,
            className: "text-muted-foreground",
          },
        ]
      : []),
    ...(showMarkup
      ? [
          {
            header: "Markup",
            cell: (b: SpecQtyBreak) =>
              b.markupPct === null ? "—" : `${formatNumber(b.markupPct)}%`,
            numeric: true,
            priority: 3 as const,
            className: "text-muted-foreground",
          },
        ]
      : []),
    ...(showPrices
      ? [
          {
            header: `Price ${unit} (CAD)`,
            cell: (b: SpecQtyBreak) => <BreakPrice of={b} priceUnitCode={priceUnitCode} />,
            numeric: true,
          },
        ]
      : []),
    ...(usdPrices
      ? [
          {
            header: `Price ${unit} (USD)`,
            cell: (b: SpecQtyBreak) => {
              const price = usd.get(b.seq);
              return (
                <span className="font-medium">
                  {breakPriceText(price?.priceEach ?? null, priceUnitCode)}
                  {price?.from === "priceList" && (
                    <span className="text-muted-foreground block text-xs font-normal">
                      Price list
                    </span>
                  )}
                  {price?.beforeIncrease && (
                    <span className="text-muted-foreground block text-xs font-normal">
                      Before increase
                    </span>
                  )}
                </span>
              );
            },
            numeric: true,
          },
        ]
      : []),
    ...(showPrices
      ? [
          {
            header: "Min. order (CAD)",
            cell: (b: SpecQtyBreak) => formatMoney(b.minOrderValue),
            numeric: true,
            priority: 2 as const,
            className: "text-muted-foreground",
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-2">
      <DataTable rows={spec.qtyBreaks} columns={columns} rowKey={(b) => b.seq} />
      {usdPrices && (
        <p className="text-muted-foreground text-xs" data-testid="usd-price-note">
          USD is what an order for that quantity is priced at today: the CAD price ÷ the US$ selling
          divisor, {formatExchangeRate("USD", usdPrices.rate)}.
          {notes.some((b) => b.from === "priceList") &&
            " Price list: from the customer's price list, which orders use before the break."}
          {notes.some((b) => b.beforeIncrease) &&
            " Before increase: a price increase on file is not in effect yet."}
        </p>
      )}
    </div>
  );
}

/** Said where the breaks of a customer not on Canadian dollars are typed; nothing for others. */
export function CadPricesNote({ spec }: { readonly spec: SpecDetail }) {
  if (spec.currencyCode === "CAD") return null;
  return (
    <p className="text-muted-foreground text-sm">
      The item keeps Canadian dollars, though the customer is billed in {spec.currencyCode}.
      {spec.usdPrices &&
        ` A USD order takes the price ÷ the US$ selling divisor, ${formatExchangeRate("USD", spec.usdPrices.rate)}, unless the customer has a USD price list for the quantity.`}
    </p>
  );
}
