import { type ItemOrdering, leadTimeText, underMinimum } from "@rl-one/domain";
import { TriangleAlertIcon } from "lucide-react";
import { formatInteger } from "@/lib/format";

/**
 * How the item on a line is ordered: its minimum, lead time and how often. Under the minimum it
 * warns and takes the line anyway: staff may have agreed a short run.
 */
export function ItemOrderingNote({
  ordering,
  quantity,
}: {
  readonly ordering: ItemOrdering;
  /** Null until one is typed. */
  readonly quantity: number | null;
}) {
  const { minQty, leadTimeDays, reorderFrequency } = ordering;
  const says = [
    ...(minQty === null ? [] : [`Minimum order ${formatInteger(minQty)}`]),
    ...(leadTimeDays === null ? [] : [`Lead time ${leadTimeText(leadTimeDays)}`]),
    ...(reorderFrequency === "" ? [] : [`Ordered: ${reorderFrequency}`]),
  ];
  if (says.length === 0) return null;
  return (
    <div className="grid gap-1.5 text-sm">
      <p className="text-muted-foreground">{says.join(" · ")}</p>
      {quantity !== null && underMinimum(ordering, quantity) && (
        <p role="note" className="text-warning-ink flex gap-2">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          {formatInteger(quantity)} is under the item's minimum order of{" "}
          {formatInteger(minQty ?? 0)}.
        </p>
      )}
    </div>
  );
}
