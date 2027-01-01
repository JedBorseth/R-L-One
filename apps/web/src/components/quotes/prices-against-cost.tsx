import type { ItemRebuildPreview } from "@rl-one/domain";
import { unitPriceText } from "@rl-one/domain/quoting";
import { useId } from "react";
import { condensedTable } from "@/components/data-table/condensed";
import { belowCostText } from "@/components/specs/spec-readiness";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";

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
  const id = useId();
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
                  <td className="px-3 py-1.5 text-right">{formatInteger(b.quantity)}</td>
                  <td className="px-3 py-1.5 text-right">{shown(cost)}</td>
                  <td className="px-3 py-1.5 text-right">{shown(b.priceEach)}</td>
                  <td
                    className={cn(
                      "px-3 py-1.5 text-right font-medium",
                      below.includes(b) && "text-critical-ink",
                    )}
                  >
                    {margin === null ? "—" : `${margin.toFixed(1)}%`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {below.length > 0 && (
        <div
          role="note"
          aria-label="Below cost"
          className="bg-critical-soft text-critical-ink grid gap-2 rounded-md px-3 py-2 text-sm"
        >
          <p>
            <b>Below cost:</b> {belowCostText(below)}
          </p>
          <div className="flex items-center gap-2">
            <Checkbox
              id={id}
              className="bg-background"
              checked={accepted}
              onCheckedChange={(v) => onAccept(v === true)}
            />
            <Label htmlFor={id} className="font-medium">
              Apply it at these prices anyway
            </Label>
          </div>
        </div>
      )}
    </div>
  );
}
