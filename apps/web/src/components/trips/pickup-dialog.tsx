import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type PurchaseOrderBookLine, type SupplierAddress, tripLabel } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { Refusal } from "@/components/refusal";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { collectionKeys } from "@/rpc/collection-trips";
import { purchasingKey } from "@/rpc/purchasing";
import { supplierAddressesAtom } from "@/rpc/suppliers";
import { saveTripPickupMutation, tripsKey } from "@/rpc/trips";
import { RlOneClient } from "@/rpc-client";
import type { PickupTarget } from "./collection-stop";
import { pickupItemText, pickupQtyText } from "./trip-rows";

const OWN = "__own";

const LAST = "__last";

export function PickupDialog({
  target,
  onOpenChange,
}: {
  readonly target: PickupTarget | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHead
          title={
            <>
              {target?.pickup ? "Edit collection stop" : "Add a collection stop"}
              {target && ` · ${tripLabel(target.trip.tripNo)}`}
            </>
          }
        >
          Pick up purchase order lines from a supplier on the way. The driver taps Collected there,
          and the goods are booked in when the truck is back, as on a collection trip.
        </DialogHead>
        {target && <PickupFields target={target} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function PickupFields({
  target,
  onDone,
}: {
  readonly target: PickupTarget;
  readonly onDone: () => void;
}) {
  const { trip, pickup } = target;
  const save = useAtomSet(saveTripPickupMutation, { mode: "promiseExit" });
  const { canCall } = useAccess();
  const [supplierCode, setSupplierCode] = useState(pickup?.supplierCode ?? "");
  const [addressId, setAddressId] = useState<string>(
    pickup?.supplierAddressId == null ? OWN : String(pickup.supplierAddressId),
  );
  const [after, setAfter] = useState<string>(LAST);
  const [notes, setNotes] = useState(pickup?.notes ?? "");
  const [picked, setPicked] = useState<ReadonlyArray<number>>(
    pickup?.collections.map((c) => c.poLineId) ?? [],
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Another supplier's lines can't come with it.
  useEffect(() => {
    if (supplierCode !== (pickup?.supplierCode ?? "")) {
      setPicked([]);
      setAddressId(OWN);
    }
  }, [supplierCode, pickup]);

  const submit = async () => {
    if (supplierCode === "") return setError("Choose the supplier");
    if (picked.length === 0) return setError("Tick at least one line to collect");
    setBusy(true);
    setError(null);
    const exit = await save({
      payload: {
        tripNo: trip.tripNo,
        ...(pickup ? { pickupId: pickup.pickupId } : {}),
        supplierCode,
        supplierAddressId: addressId === OWN ? null : Number(addressId),
        ...(pickup || after === LAST ? {} : { afterStops: Number(after) }),
        notes,
        collections: picked.map((poLineId) => ({ poLineId })),
      },
      reactivityKeys: [tripsKey, ...collectionKeys],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(pickup ? "Collection stop saved" : "Collection stop added");
      onDone();
    } else setError(describeExit(exit) ?? "Could not save the collection stop");
  };

  return (
    <div className="grid gap-4">
      <Labelled tight id="pickup-supplier" label="Supplier">
        <SupplierSelect id="pickup-supplier" value={supplierCode} onChange={setSupplierCode} />
      </Labelled>
      {supplierCode !== "" && (
        <AddressSelect supplierCode={supplierCode} value={addressId} onChange={setAddressId} />
      )}
      {!pickup && (
        <Labelled tight id="pickup-after" label="Where on the trip">
          <Choice
            value={after}
            onChange={setAfter}
            options={[
              trip.stops.length > 0 && ["0", "Before the first drop"],
              ...trip.stops.slice(0, -1).map(
                (s) =>
                  [
                    String(s.seq),
                    <>
                      After drop {s.seq}, {s.customerName}
                    </>,
                  ] as const,
              ),
              [LAST, trip.stops.length === 0 ? "On the trip" : "After the last drop"],
            ]}
            id="pickup-after"
            className="w-full"
          />
        </Labelled>
      )}
      {supplierCode !== "" &&
        (canCall("listPurchaseOrderLines") ? (
          <LinePicker
            supplierCode={supplierCode}
            tripNo={trip.tripNo}
            picked={picked}
            onChange={setPicked}
          />
        ) : (
          <p className="text-muted-foreground text-sm">
            Seeing a supplier's purchase order lines needs purchasing's view permission.
          </p>
        ))}
      <Labelled tight id="pickup-notes" label="Notes for the driver">
        <Textarea
          id="pickup-notes"
          value={notes}
          maxLength={500}
          rows={2}
          onChange={(e) => setNotes(e.target.value)}
        />
      </Labelled>
      <Refusal message={error} plain />
      <DialogButtons
        onCancel={onDone}
        save={pickup ? "Save" : "Add collection stop"}
        disabled={busy}
        onSave={() => void submit()}
      />
    </div>
  );
}

function AddressSelect({
  supplierCode,
  value,
  onChange,
}: {
  readonly supplierCode: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const addresses = AsyncResult.getOrElse(
    useAtomValue(supplierAddressesAtom(supplierCode)),
    () => [] as ReadonlyArray<SupplierAddress>,
  ).filter((a) => a.active || String(a.id) === value);
  const place = (a: SupplierAddress) =>
    [a.name, a.addressLines[0], a.city].filter((s) => s && s.trim() !== "").join(", ");
  return (
    <Labelled tight id="pickup-address" label="Collect from">
      <Choice
        value={value}
        onChange={onChange}
        options={[
          [OWN, "The supplier's own address"],
          ...addresses.map(
            (a) =>
              [
                String(a.id),
                <>
                  {place(a) || `Address ${a.number}`}
                  {a.location ? "" : " (not on the map)"}
                </>,
              ] as const,
          ),
        ]}
        id="pickup-address"
        className="w-full"
      />
    </Labelled>
  );
}

/** The supplier's lines with something still to collect, to tick for the stop. */
function LinePicker({
  supplierCode,
  tripNo,
  picked,
  onChange,
}: {
  readonly supplierCode: string;
  readonly tripNo: number;
  readonly picked: ReadonlyArray<number>;
  readonly onChange: (ids: ReadonlyArray<number>) => void;
}) {
  const result = useAtomValue(
    RlOneClient.query(
      "listPurchaseOrderLines",
      { supplierCode, outstandingOnly: true, limit: 300 },
      { reactivityKeys: [purchasingKey] },
    ),
  );
  if (!AsyncResult.isSuccess(result))
    return <p className="text-muted-foreground text-sm">Loading the supplier's lines…</p>;
  const lines = result.value.filter((l) => l.toCollectQty > 0 || picked.includes(l.id));
  const onOther = (l: PurchaseOrderBookLine) =>
    l.collectionTripNo !== null && l.collectionTripNo !== tripNo && !l.collectionTripCollected;
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1 text-sm font-medium">What to collect</legend>
      {lines.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Nothing is waiting to be collected from this supplier.
        </p>
      ) : (
        <ul className="max-h-72 divide-y overflow-y-auto rounded-md border">
          {lines.map((l) => (
            <li key={l.id}>
              {/* biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside */}
              <label className="flex items-start gap-3 p-2 text-sm">
                <Checkbox
                  className="mt-0.5"
                  checked={picked.includes(l.id)}
                  aria-label={`Collect PO ${l.poNo}/${l.lineNo}`}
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
                  {l.partNo && (
                    <span className="font-mono text-[0.93em]">{pickupItemText(l)} </span>
                  )}
                  <span className="text-muted-foreground">{l.description}</span>
                  <span className="text-muted-foreground block text-xs">
                    {pickupQtyText(l.toCollectQty, l)} to collect
                    {l.pallets !== null && ` · ${l.pallets} pallet${l.pallets === 1 ? "" : "s"}`}
                    {l.dueOn && ` · due ${formatDate(l.dueOn)}`}
                    {onOther(l) && ` · on ${tripLabel(l.collectionTripNo!)}: moves here`}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
