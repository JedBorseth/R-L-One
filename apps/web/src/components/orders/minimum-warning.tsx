import type { PriceCurrency } from "@rl-one/domain";
import { TriangleAlertIcon } from "lucide-react";
import { useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { formatInteger, formatMoneyIn } from "@/lib/format";

/**
 * A line worth less than the minimum order value of its quantity break (go-live questionnaire
 * Q6): what it falls short of, and the tick that takes it anyway.
 */
export function MinimumWarning({
  lineValue,
  minimum,
  currency,
  accepted,
  onAccept,
}: {
  readonly lineValue: number;
  readonly minimum: { readonly breakQuantity: number; readonly minOrderValue: number };
  /** The order's: both figures are in it. */
  readonly currency: PriceCurrency;
  readonly accepted: boolean;
  readonly onAccept: (accepted: boolean) => void;
}) {
  const id = useId();
  return (
    <div
      role="note"
      className="bg-warning-soft text-warning-ink grid gap-2.5 rounded-lg px-3 py-2.5 text-sm"
    >
      <p className="flex gap-2">
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>
          {formatMoneyIn(lineValue, currency)} is below the{" "}
          {formatMoneyIn(minimum.minOrderValue, currency)} minimum order value at{" "}
          {formatInteger(minimum.breakQuantity)}.
        </span>
      </p>
      <div className="flex items-center gap-2 pl-6">
        <Checkbox
          id={id}
          checked={accepted}
          onCheckedChange={(checked) => onAccept(checked === true)}
        />
        <Label htmlFor={id} className="font-normal">
          Take the line below the minimum
        </Label>
      </div>
    </div>
  );
}
