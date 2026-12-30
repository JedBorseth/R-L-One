import type { OtherLinePrice, PriceCurrency } from "@rl-one/domain";
import { useId } from "react";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { usePriceUnits } from "@/hooks/use-price-units";
import { formatInteger } from "@/lib/format";

/** "Line 2 was re-priced with it." */
export const repricedText = (lines: ReadonlyArray<OtherLinePrice>) =>
  lines.length === 1
    ? `Line ${lines[0]!.lineNo} was re-priced with it.`
    : `Lines ${lines.map((l) => l.lineNo).join(", ")} were re-priced with it.`;

/**
 * Lines for one item on an order share its price break, so a change to how many the order takes
 * can move the others' (docs/departures.md, "A price break is set by the item's whole quantity on
 * the order"). Lists each line's price now and re-priced, and asks which it keeps. Shows nothing
 * when no other line would change.
 */
export function OtherLines({
  lines,
  currency,
  reprice,
  onReprice,
}: {
  readonly lines: ReadonlyArray<OtherLinePrice>;
  /** The order's, at its rate. */
  readonly currency: PriceCurrency;
  readonly reprice: boolean;
  readonly onReprice: (reprice: boolean) => void;
}) {
  const id = useId();
  const { unitPrice } = usePriceUnits();
  if (lines.length === 0) return null;
  const one = lines.length === 1;
  return (
    <fieldset className="bg-muted/40 grid gap-2.5 rounded-lg border px-4 py-3 text-sm">
      <legend className="sr-only">Other lines for the same item</legend>
      <div className="font-medium">
        {one ? "Another line for the same item changes" : "Other lines for the same item change"}{" "}
        price break
      </div>
      <ul className="tabular grid gap-0.5" aria-label="Other lines for the same item">
        {lines.map((l) => (
          <li key={l.lineId}>
            Line {l.lineNo} · {formatInteger(l.quantity)}
            {l.price !== null && l.newPrice !== null && (
              <>
                : {unitPrice(l.price, l.priceUnitCode, currency)} →{" "}
                {unitPrice(l.newPrice, l.priceUnitCode, currency)}
              </>
            )}
          </li>
        ))}
      </ul>
      <RadioGroup
        aria-label="Price of the other lines"
        value={reprice ? "reprice" : "keep"}
        onValueChange={(value) => onReprice(value === "reprice")}
        className="gap-2.5"
      >
        <div className="flex items-center gap-2.5">
          <RadioGroupItem id={`${id}-reprice`} value="reprice" />
          <Label htmlFor={`${id}-reprice`} className="font-normal">
            Re-price {one ? "it" : "them"} too
          </Label>
        </div>
        <div className="flex items-center gap-2.5">
          <RadioGroupItem id={`${id}-keep`} value="keep" />
          <Label htmlFor={`${id}-keep`} className="font-normal">
            Keep {one ? "its price" : "their prices"}
          </Label>
        </div>
      </RadioGroup>
    </fieldset>
  );
}
