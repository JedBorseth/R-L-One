import { useAtomValue } from "@effect/atom-react";
import { tripLabel } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { poTypeLabels } from "@/components/purchasing/po-meta";
import { Checkbox } from "@/components/ui/checkbox";
import { formatDate } from "@/lib/format";
import { purchasingKey } from "@/rpc/purchasing";
import { RlOneClient } from "@/rpc-client";
import { pickupItemText, pickupQtyText } from "./trip-rows";

/**
 * Open PO lines with something left to collect, of one PO or one supplier, to tick. With `tripNo`
 * they are for a stop on that trip, which keeps the lines it has.
 */
export function PoLinePicker({
  filter,
  tripNo,
  picked,
  onChange,
}: {
  readonly filter: { readonly poNo: number } | { readonly supplierCode: string };
  readonly tripNo?: number;
  readonly picked: ReadonlyArray<number>;
  readonly onChange: (ids: ReadonlyArray<number>) => void;
}) {
  const onTrip = tripNo !== undefined;
  const result = useAtomValue(
    RlOneClient.query(
      "listPurchaseOrderLines",
      { ...filter, outstandingOnly: true, limit: 300 },
      { reactivityKeys: [purchasingKey] },
    ),
  );
  if (!AsyncResult.isSuccess(result))
    return (
      <p className="text-muted-foreground text-sm">
        Loading the {onTrip ? "supplier's" : "PO"} lines…
      </p>
    );
  const lines = result.value.filter((l) => l.toCollectQty > 0 || (onTrip && picked.includes(l.id)));
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1 text-sm font-medium">
        {onTrip ? "What to collect" : "What to pick up"}
      </legend>
      {lines.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {onTrip
            ? "Nothing is waiting to be collected from this supplier."
            : "Nothing on it is waiting to be collected."}
        </p>
      ) : (
        <ul className="max-h-72 divide-y overflow-y-auto rounded-md border">
          {lines.map((l) => {
            const item = (
              <>
                {l.partNo && <span className="font-mono text-[0.93em]">{pickupItemText(l)} </span>}
                <span className="text-muted-foreground">{l.description}</span>
              </>
            );
            return (
              <li key={l.id}>
                {/* biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside */}
                <label className="flex items-start gap-3 p-2 text-sm">
                  <Checkbox
                    className="mt-0.5"
                    checked={picked.includes(l.id)}
                    aria-label={`${onTrip ? "Collect" : "Pick up"} PO ${l.poNo}/${l.lineNo}`}
                    onCheckedChange={(checked) =>
                      onChange(
                        checked === true ? [...picked, l.id] : picked.filter((id) => id !== l.id),
                      )
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">
                      PO {l.poNo}/{l.lineNo}
                    </span>{" "}
                    {onTrip ? (
                      item
                    ) : (
                      <>
                        <span className="text-muted-foreground">
                          {poTypeLabels[l.poType]} · {l.supplierName}
                        </span>
                        <span className="block">{item}</span>
                      </>
                    )}
                    <span className="text-muted-foreground block text-xs">
                      {pickupQtyText(l.toCollectQty, l)} to collect
                      {l.pallets !== null && ` · ${l.pallets} pallet${l.pallets === 1 ? "" : "s"}`}
                      {l.dueOn && ` · due ${formatDate(l.dueOn)}`}
                      {l.collectionTripNo !== null &&
                        l.collectionTripNo !== tripNo &&
                        !l.collectionTripCollected &&
                        ` · on ${tripLabel(l.collectionTripNo)}: moves here`}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </fieldset>
  );
}
