import { useAtomValue } from "@effect/atom-react";
import { type SupplierAddress, tripLabel } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { Refusal } from "@/components/refusal";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { useSave } from "@/lib/use-save";
import { collectionKeys } from "@/rpc/collection-trips";
import { supplierAddressesAtom } from "@/rpc/suppliers";
import { saveTripPickupMutation, tripsKey } from "@/rpc/trips";
import type { PickupTarget } from "./collection-stop";
import { PoLinePicker } from "./po-line-picker";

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
  const save = useSave(saveTripPickupMutation, [tripsKey, ...collectionKeys]);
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

  // Another supplier's lines can't come with it.
  useEffect(() => {
    if (supplierCode !== (pickup?.supplierCode ?? "")) {
      setPicked([]);
      setAddressId(OWN);
    }
  }, [supplierCode, pickup]);

  const submit = async () => {
    if (supplierCode === "") return save.refuse("Choose the supplier");
    if (picked.length === 0) return save.refuse("Tick at least one line to collect");
    const saved = await save.run({
      tripNo: trip.tripNo,
      ...(pickup ? { pickupId: pickup.pickupId } : {}),
      supplierCode,
      supplierAddressId: addressId === OWN ? null : Number(addressId),
      ...(pickup || after === LAST ? {} : { afterStops: Number(after) }),
      notes,
      collections: picked.map((poLineId) => ({ poLineId })),
    });
    if (!saved) return;
    toast.success(pickup ? "Collection stop saved" : "Collection stop added");
    onDone();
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
              ...trip.stops
                .slice(0, -1)
                .map((s) => [String(s.seq), `After drop ${s.seq}, ${s.customerName}`] as const),
              [LAST, trip.stops.length === 0 ? "On the trip" : "After the last drop"],
            ]}
            id="pickup-after"
            className="w-full"
          />
        </Labelled>
      )}
      {supplierCode !== "" &&
        (canCall("listPurchaseOrderLines") ? (
          <PoLinePicker
            filter={{ supplierCode }}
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
      <Refusal message={save.error} plain />
      <DialogButtons
        onCancel={onDone}
        save={pickup ? "Save" : "Add collection stop"}
        disabled={save.busy}
        onSave={submit}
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
                `${place(a) || `Address ${a.number}`}${a.location ? "" : " (not on the map)"}`,
              ] as const,
          ),
        ]}
        id="pickup-address"
        className="w-full"
      />
    </Labelled>
  );
}
