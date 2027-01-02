import type { DespatchableLine } from "@rl-one/domain";
import { deliverToCity, deliverToLabel, deliverToName } from "@/components/despatch/model";
import { OneLine } from "@/components/one-line";
import { cn } from "@/lib/utils";

/**
 * Where a line's goods go, in a list: the town, which tells two places apart, is never cut. The
 * name before it gives way, and "Account address" goes altogether in a list with no room for it.
 */
export function DeliverToCell({
  line,
  className,
}: {
  readonly line: DespatchableLine;
  readonly className?: string | undefined;
}) {
  const city = deliverToCity(line);
  return (
    <OneLine fill className={cn("min-w-32", className)} text={deliverToLabel(line)}>
      <span className="flex gap-1">
        <span
          className={cn(
            "truncate",
            city && line.deliveryAddressId === null && "in-data-fit-tight:hidden",
          )}
        >
          {deliverToName(line)}
        </span>{" "}
        {city && <span data-kept="">{city}</span>}
      </span>
    </OneLine>
  );
}
