import type { ItemRebuildPreview } from "@rl-one/domain";
import { unitPriceText } from "@rl-one/domain/quoting";
import { condensedTable } from "@/components/data-table/condensed";
import { belowCostText } from "@/components/specs/spec-readiness";
import { TickBox } from "@/components/tick-box";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Callout, Num } from "./parts";

type Breaks = ItemRebuildPreview["breaks"];

const shown = (v: number | null) => (v === null ? "—" : unitPriceText(v));

/**
 * What a rebuilt item would sell at beside what it now costs, before the rebuild is applied. A
 * price below its cost has to be agreed to: keeping the item's prices is the usual choice, and
 * they were set on an older cost.
 */
export function PricesAgainstCost({
  breaks,
  below,
  accepted,
  onAccept,
}: {
  readonly breaks: Breaks;
  /** Those that sell for less than they cost. */
  readonly below: Breaks;
  readonly accepted: boolean;
  readonly onAccept: (accepted: boolean) => void;
}) {
  return (
    <div className="grid gap-2">
      <div className="overflow-x-auto rounded-md border">
        <table
          data-many-lines=""
          aria-label="Prices against the new cost"
          className={cn("w-full text-sm", condensedTable)}
        >
          <thead className="text-muted-foreground bg-muted/50 text-xs">
            <tr>
              {["Quantity", "New cost each", "Price each", "Margin"].map((heading) => (
                <th key={heading} scope="col" className="px-3 py-2 text-right font-medium">
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {breaks.map((b) => {
              const cost = b.totalCostPer1000 === null ? null : b.totalCostPer1000 / 1000;
              const margin =
                cost === null || b.priceEach === null || b.priceEach <= 0
                  ? null
                  : (1 - cost / b.priceEach) * 100;
              return (
                <tr key={b.quantity} className="border-t">
                  <Num>{formatInteger(b.quantity)}</Num>
                  <Num>{shown(cost)}</Num>
                  <Num>{shown(b.priceEach)}</Num>
                  <Num className={cn("font-medium", below.includes(b) && "text-critical-ink")}>
                    {margin === null ? "—" : `${margin.toFixed(1)}%`}
                  </Num>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {below.length > 0 && (
        <Callout as="div" tone="critical" note="Below cost" className="grid gap-2">
          <p>
            <b>Below cost:</b> {belowCostText(below)}
          </p>
          <TickBox
            boxClassName="bg-background"
            checked={accepted}
            onChange={onAccept}
            labelClassName="font-medium"
            label="Apply it at these prices anyway"
          />
        </Callout>
      )}
    </div>
  );
}
