import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type MapStop,
  type PurchaseOrderBookLine,
  type SupplierAddress,
  TRIP_PICKUP_KIND_LABELS,
  type Trip,
  type TripPickup,
  type TripPickupKind,
  tripLabel,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  PackageOpenIcon,
  PencilIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { PurchaseOrderLink } from "@/components/links";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate, formatPlace, qty } from "@/lib/format";
import { cn } from "@/lib/utils";
import { collectionKeys } from "@/rpc/collection-trips";
import { purchasingKey } from "@/rpc/purchasing";
import { supplierAddressesAtom } from "@/rpc/suppliers";
import { removeTripPickupMutation, saveTripPickupMutation, tripsKey } from "@/rpc/trips";
import { RlOneClient } from "@/rpc-client";

/**
 * Collection stops on a delivery trip (docs/transport.md, "Collection stops"): a call at a
 * supplier among the drops to pick up purchase order lines on the way.
 */

/** Where Google Maps should go for a collection stop: its pin, else its address. */
export const mapPickup = (pickup: TripPickup): MapStop | null =>
  pickup.location ??
  ([...pickup.collectFrom.lines, ...formatPlace(pickup.collectFrom)].join(", ").trim() || null);

/** "Collection stop" (or a quick stop's "Pick up" / "Drop off") as a badge, so it never reads as a delivery. */
export function PickupBadge({ kind = "collect" }: { readonly kind?: TripPickupKind }) {
  return (
    <Badge variant="outline" className="border-primary text-primary gap-1">
      <PackageOpenIcon className="size-3" />
      {kind === "collect" ? "Collection stop" : TRIP_PICKUP_KIND_LABELS[kind]}
    </Badge>
  );
}

/** What the stop is called: its supplier, or a quick stop's description. */
export const pickupName = (pickup: TripPickup) =>
  pickup.kind === "collect" ? (pickup.supplierName ?? "") : pickup.description;

/** What a collection stop is: the supplier, where, what to pick up, when. */
export function PickupSummary({
  pickup,
  extra,
}: {
  readonly pickup: TripPickup;
  readonly extra?: ReactNode;
}) {
  const { can } = useAccess();
  const quick = pickup.kind !== "collect";
  const place = quick
    ? pickup.collectFrom.lines.join(", ")
    : (formatPlace(pickup.collectFrom)[0] ?? "");
  const at =
    !quick && pickup.collectFrom.name !== pickup.supplierName ? pickup.collectFrom.name : "";
  return (
    <div className="min-w-0 flex-1">
      <p className="flex flex-wrap items-center gap-2 font-medium">
        <PickupBadge kind={pickup.kind} />
        <span className={cn("truncate", pickup.doneAt !== null && "line-through")}>
          {pickupName(pickup)}
          {at && <span className="text-muted-foreground font-normal"> · {at}</span>}
        </span>
        {pickup.doneAt !== null && <Badge variant="secondary">Done</Badge>}
      </p>
      <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
        {place && <span>{place}</span>}
        {quick && pickup.collectFrom.contactName && (
          <span>Ask for {pickup.collectFrom.contactName}</span>
        )}
        {quick && pickup.collectFrom.phone && <span>{pickup.collectFrom.phone}</span>}
        {(!quick || pickup.pallets > 0) && (
          <span className="tabular">
            {pickup.kind === "dropoff" ? "Drops off" : "Picks up"} {pickup.pallets} pallet
            {pickup.pallets === 1 ? "" : "s"}
          </span>
        )}
        {pickup.arriveAt && <span className="tabular">ETA {pickup.arriveAt}</span>}
        {!pickup.location && can("contacts.view") && (
          <span className="text-warning-foreground inline-flex items-center gap-1">
            <TriangleAlertIcon className="size-3" />
            Not on the map: time not estimated
          </span>
        )}
        {extra}
      </p>
      <ul className="text-muted-foreground mt-0.5 text-xs">
        {pickup.collections.map((c) => (
          <li key={c.poLineId}>
            <PurchaseOrderLink poNo={c.poNo}>
              PO {c.poNo}/{c.lineNo}
            </PurchaseOrderLink>{" "}
            · {c.partNo ? `${c.partNo} ` : ""}
            {c.description} · {qty(c.tripQty)} {c.unitCode} · {c.pallets} pallet
            {c.pallets === 1 ? "" : "s"}
            {c.collectedQty !== null && ` · collected ${qty(c.collectedQty)}`}
          </li>
        ))}
      </ul>
      {pickup.notes && <p className="text-muted-foreground text-xs">{pickup.notes}</p>}
    </div>
  );
}

/** A new collection stop on `trip`, or one of its stops to change. */
export type PickupTarget = { readonly trip: Trip; readonly pickup: TripPickup | null };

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
        <DialogHeader>
          <DialogTitle>
            {target?.pickup ? "Edit collection stop" : "Add a collection stop"}
            {target && ` · ${tripLabel(target.trip.tripNo)}`}
          </DialogTitle>
          <DialogDescription>
            Pick up purchase order lines from a supplier on the way. The driver taps Collected
            there, and the goods are booked in when the truck is back, as on a collection trip.
          </DialogDescription>
        </DialogHeader>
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
      <div className="grid gap-1.5">
        <Label htmlFor="pickup-supplier">Supplier</Label>
        <SupplierSelect id="pickup-supplier" value={supplierCode} onChange={setSupplierCode} />
      </div>
      {supplierCode !== "" && (
        <AddressSelect supplierCode={supplierCode} value={addressId} onChange={setAddressId} />
      )}
      {!pickup && (
        <div className="grid gap-1.5">
          <Label htmlFor="pickup-after">Where on the trip</Label>
          <Select value={after} onValueChange={setAfter}>
            <SelectTrigger id="pickup-after" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {trip.stops.length > 0 && <SelectItem value="0">Before the first drop</SelectItem>}
              {trip.stops.slice(0, -1).map((s) => (
                <SelectItem key={s.despatchNo} value={String(s.seq)}>
                  After drop {s.seq}, {s.customerName}
                </SelectItem>
              ))}
              <SelectItem value={LAST}>
                {trip.stops.length === 0 ? "On the trip" : "After the last drop"}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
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
      <div className="grid gap-1.5">
        <Label htmlFor="pickup-notes">Notes for the driver</Label>
        <Textarea
          id="pickup-notes"
          value={notes}
          maxLength={500}
          rows={2}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button disabled={busy} onClick={() => void submit()}>
          {pickup ? "Save" : "Add collection stop"}
        </Button>
      </DialogFooter>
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
    <div className="grid gap-1.5">
      <Label htmlFor="pickup-address">Collect from</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id="pickup-address" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={OWN}>The supplier's own address</SelectItem>
          {addresses.map((a) => (
            <SelectItem key={a.id} value={String(a.id)}>
              {place(a) || `Address ${a.number}`}
              {a.location ? "" : " (not on the map)"}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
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
                  {l.partNo && <span className="font-mono text-[0.93em]">{l.partNo} </span>}
                  <span className="text-muted-foreground">{l.description}</span>
                  <span className="text-muted-foreground block text-xs">
                    {qty(l.toCollectQty)} {l.unitCode} to collect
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

/** A delivery stop or a collection stop, in the trip's order. */
export type TripRow =
  | { readonly kind: "stop"; readonly stop: Trip["stops"][number] }
  | { readonly kind: "pickup"; readonly pickup: TripPickup };

/** The trip's delivery and collection stops in driving order. */
export const tripRows = (trip: Trip): ReadonlyArray<TripRow> => {
  const rows: Array<TripRow> = [];
  const placed = (n: number) =>
    trip.pickups.filter((p) => Math.min(p.afterStops, trip.stops.length) === n);
  for (const pickup of placed(0)) rows.push({ kind: "pickup", pickup });
  trip.stops.forEach((stop, i) => {
    rows.push({ kind: "stop", stop });
    for (const pickup of placed(i + 1)) rows.push({ kind: "pickup", pickup });
  });
  return rows;
};

/** Where `rows` put each collection stop, for `setTripStops`. */
export const pickupPlaces = (rows: ReadonlyArray<TripRow>) => {
  let after = 0;
  const places: Array<{ pickupId: number; afterStops: number }> = [];
  for (const row of rows) {
    if (row.kind === "stop") after++;
    else places.push({ pickupId: row.pickup.pickupId, afterStops: after });
  }
  return places;
};

/** A collection stop on the trip card, with its own move, edit and remove buttons. */
export function PickupRow({
  trip,
  pickup,
  editable,
  first,
  last,
  onMove,
  onEdit,
}: {
  readonly trip: Trip;
  readonly pickup: TripPickup;
  readonly editable: boolean;
  readonly first: boolean;
  readonly last: boolean;
  readonly onMove: (by: -1 | 1) => void;
  readonly onEdit: () => void;
}) {
  const remove = useAtomSet(removeTripPickupMutation, { mode: "promiseExit" });
  const quick = pickup.kind !== "collect";
  const name = quick
    ? `the stop ${pickup.description}`
    : `the collection stop at ${pickup.supplierName}`;
  return (
    <li
      className="flex flex-wrap items-start gap-3 py-2"
      aria-label={
        quick
          ? `${TRIP_PICKUP_KIND_LABELS[pickup.kind]}: ${pickup.description}`
          : `Collection stop: ${pickup.supplierName}`
      }
    >
      <span className="border-primary text-primary flex size-6 shrink-0 items-center justify-center rounded-full border">
        <PackageOpenIcon className="size-3.5" />
      </span>
      <PickupSummary pickup={pickup} />
      {editable && (
        <div className="flex flex-wrap items-center gap-1">
          {/* A quick stop is changed on the delivery board. */}
          {!quick && (
            <Button variant="ghost" size="sm" className="h-8" onClick={onEdit}>
              <PencilIcon />
              Edit
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={`Move ${name} up`}
            disabled={first}
            onClick={() => onMove(-1)}
          >
            <ArrowUpIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={`Move ${name} down`}
            disabled={last}
            onClick={() => onMove(1)}
          >
            <ArrowDownIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={`Take ${name} off ${tripLabel(trip.tripNo)}`}
            onClick={async () => {
              const exit = await remove({
                payload: { tripNo: trip.tripNo, pickupId: pickup.pickupId },
                reactivityKeys: [tripsKey, ...collectionKeys],
              });
              if (Exit.isFailure(exit))
                toast.error(describeExit(exit) ?? "Could not take the stop off");
            }}
          >
            <XIcon />
          </Button>
        </div>
      )}
    </li>
  );
}
