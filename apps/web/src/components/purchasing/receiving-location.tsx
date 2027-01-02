import { useAtomValue } from "@effect/atom-react";
import type { PurchaseOrderLine, PurchaseOrderType } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { useDefaultLocation } from "@/components/app/use-my-defaults";
import { takesPallets } from "@/components/purchasing/receipt-pallets";
import { isRoll } from "@/components/stock/roll-figures";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useTakesScans } from "@/lib/scans";
import { locationCodesAtom } from "@/rpc/stock";

/** The main warehouse, where goods go when nobody says otherwise. */
const MAIN = "WHSE";

/** Whether a line's goods go to a stock location: anything stocked but board, kept by the sheet. */
export const takesLocation = (
  poType: PurchaseOrderType,
  line: Pick<PurchaseOrderLine, "partId" | "priceBasis" | "rollWidthIn" | "lbPerMsf">,
) => takesPallets(poType, line) || (line.partId !== null && isRoll(line));

/**
 * Where a delivery is put as it is booked in: the receiver's own default location (their
 * preferences, or the default cost centre's), else the main warehouse.
 */
export function useReceivingLocation() {
  const mine = useDefaultLocation();
  const locations = AsyncResult.getOrElse(useAtomValue(locationCodesAtom), () => []).filter(
    (l) => l.active,
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const code = chosen ?? mine ?? (locations.some((l) => l.code === MAIN) ? MAIN : "");
  return { code, choose: setChosen, locations };
}

export function ReceivingLocationField({
  id,
  location: { code, choose, locations },
  withBoard,
}: {
  readonly id: string;
  readonly location: ReturnType<typeof useReceivingLocation>;
  /** Board is in the delivery too: it goes to the main location whatever is chosen here. */
  readonly withBoard: boolean;
}) {
  // A location's label scanned is where it all goes, whichever box has the cursor.
  useTakesScans((scanned) => {
    const to = locations.find((l) => l.code.toUpperCase() === scanned.toUpperCase());
    if (to === undefined) return null;
    return () => {
      choose(to.code);
      return `Going to ${to.code}`;
    };
  });
  if (locations.length === 0) return null;
  return (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={id}>Put in</Label>
      <Select none="Main warehouse" value={code} onValueChange={choose}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder="Main warehouse" />
        </SelectTrigger>
        <SelectContent>
          {locations.map((l) => (
            <SelectItem key={l.code} value={l.code}>
              {l.description && l.description !== l.code ? `${l.code}: ${l.description}` : l.code}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-muted-foreground text-xs">
        The stock location every pallet goes to. Move any that belong elsewhere on Finished stock.
        {withBoard &&
          " Board is kept by the sheet, not by location: it stays at the main location."}
      </p>
    </div>
  );
}
