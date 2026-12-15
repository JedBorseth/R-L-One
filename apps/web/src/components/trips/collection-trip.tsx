import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type CollectionTrip,
  type IsoDate,
  type TripCollection,
  type TripStatus,
  tripLabel,
  truckPallets,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { ArrowDownIcon, ArrowUpIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form";
import { CustomerLink, PurchaseOrderLink, SupplierLink } from "@/components/links";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { describeExit } from "@/lib/errors";
import { date, formatNumber, formatPlace, qty } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  collectionKeys,
  createCollectionTripMutation,
  setTripCollectionsMutation,
  updateCollectionTripMutation,
} from "@/rpc/collection-trips";
import { driversAtom, trucksAtom } from "@/rpc/transport";

/**
 * Collection trips (OrderlineBOX PCKm031; docs/transport.md, "Collection trips"): a trip on
 * one of our trucks that fetches purchase order lines from suppliers.
 */

export const areaText = (ft2: number | null) =>
  ft2 === null ? "—" : `${formatNumber(Math.round(ft2))} ft²`;

/** A new collection trip, or one to change. */
export type CollectionTripTarget =
  | { readonly kind: "new"; readonly date: string }
  | { readonly kind: "edit"; readonly trip: CollectionTrip };

const USUAL = "__usual";
const NONE = "__none";

const TripForm = Schema.Struct({
  tripDate: Schema.String.check(
    Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Choose the day" }),
  ),
  truckCode: Schema.String.check(
    Schema.makeFilter((s: string) => (s === "" ? "Choose a truck" : undefined)),
  ),
  driverCode: Schema.String,
  departAt: Schema.String.check(
    Schema.isPattern(/^$|^([01]\d|2[0-3]):[0-5]\d$/, { message: "A time like 07:30" }),
  ),
  notes: Schema.String,
});

export function CollectionTripDialog({
  target,
  onOpenChange,
  onSaved,
}: {
  readonly target: CollectionTripTarget | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSaved?: (trip: CollectionTrip) => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {target?.kind === "edit"
              ? `Edit ${tripLabel(target.trip.tripNo)}`
              : "New collection trip"}
          </DialogTitle>
          <DialogDescription>
            A run to fetch goods from suppliers. A new trip starts with the truck's usual driver.
          </DialogDescription>
        </DialogHeader>
        {target && (
          <TripFields
            target={target}
            onDone={(trip) => {
              onOpenChange(false);
              if (trip) onSaved?.(trip);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function TripFields({
  target,
  onDone,
}: {
  readonly target: CollectionTripTarget;
  readonly onDone: (trip?: CollectionTrip) => void;
}) {
  const create = useAtomSet(createCollectionTripMutation, { mode: "promiseExit" });
  const update = useAtomSet(updateCollectionTripMutation, { mode: "promiseExit" });
  const trucks = AsyncResult.getOrElse(useAtomValue(trucksAtom(false)), () => []);
  const drivers = AsyncResult.getOrElse(useAtomValue(driversAtom(false)), () => []);
  const [error, setError] = useState<string | null>(null);
  const trip = target.kind === "edit" ? target.trip : null;
  const form = useAppForm({
    defaultValues: {
      tripDate: trip?.tripDate ?? (target.kind === "new" ? target.date : ""),
      truckCode: trip?.truckCode ?? "",
      driverCode: trip ? (trip.driverCode ?? NONE) : USUAL,
      departAt: trip?.departAt ?? "",
      notes: trip?.notes ?? "",
    },
    validators: { onChange: Schema.toStandardSchemaV1(TripForm) },
    onSubmit: async ({ value }) => {
      setError(null);
      const driverCode = value.driverCode === NONE ? null : value.driverCode;
      const departAt = value.departAt === "" ? null : value.departAt;
      const exit: Exit.Exit<CollectionTrip, unknown> =
        target.kind === "edit"
          ? await update({
              payload: {
                tripNo: target.trip.tripNo,
                tripDate: value.tripDate as IsoDate,
                truckCode: value.truckCode,
                driverCode,
                departAt,
                notes: value.notes.trim(),
              },
              reactivityKeys: collectionKeys,
            })
          : await create({
              payload: {
                tripDate: value.tripDate as IsoDate,
                truckCode: value.truckCode,
                ...(value.driverCode === USUAL ? {} : { driverCode }),
                departAt,
                notes: value.notes.trim(),
              },
              reactivityKeys: collectionKeys,
            });
      if (Exit.isSuccess(exit)) {
        toast.success(`${tripLabel(exit.value.tripNo)} saved`);
        onDone(exit.value);
      } else {
        setError(describeExit(exit));
      }
    },
  });
  const truckOptions = [
    ...trucks.map((t) => ({ value: t.code, label: `${t.name} (${truckPallets(t)} pallets)` })),
    ...(trip && !trucks.some((t) => t.code === trip.truckCode)
      ? [{ value: trip.truckCode, label: trip.truckName }]
      : []),
  ];
  const driverOptions = [
    ...(trip ? [] : [{ value: USUAL, label: "The truck's usual driver" }]),
    { value: NONE, label: "No driver yet" },
    ...drivers.map((d) => ({ value: d.code, label: `${d.name} (${d.code})` })),
    ...(trip?.driverCode && !drivers.some((d) => d.code === trip.driverCode)
      ? [{ value: trip.driverCode, label: trip.driverName ?? trip.driverCode }]
      : []),
  ];
  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.AppField name="tripDate">
        {(f) => <f.TextField label="Day" type="date" />}
      </form.AppField>
      <form.AppField name="truckCode">
        {(f) => <f.SelectField label="Truck" options={truckOptions} placeholder="Choose a truck" />}
      </form.AppField>
      <form.AppField name="driverCode">
        {(f) => <f.SelectField label="Driver" options={driverOptions} />}
      </form.AppField>
      <form.AppField name="departAt">
        {(f) => (
          <f.TextField
            label="Leaves at"
            type="time"
            description="Leave empty for the first departure in the trip settings."
          />
        )}
      </form.AppField>
      <form.AppField name="notes">
        {(f) => <f.TextareaField label="Notes" rows={2} />}
      </form.AppField>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onDone()}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

/** The trip's status as the delivery trips show theirs. */
export function CollectionTripStatus({ status }: { readonly status: TripStatus }) {
  return <StatusBadge status={status} kind="trip" />;
}

const lineName = (c: TripCollection) => `PO ${c.poNo}/${c.lineNo}`;

/**
 * The trip's collections in order, grouped as the truck calls at each supplier. A planned
 * trip's lines can be reordered, given pallets by hand, or taken off.
 */
export function CollectionList({
  trip,
  editable,
}: {
  readonly trip: CollectionTrip;
  readonly editable: boolean;
}) {
  const setCollections = useAtomSet(setTripCollectionsMutation, { mode: "promiseExit" });
  const label = tripLabel(trip.tripNo);
  const save = async (
    collections: ReadonlyArray<{ poLineId: number; pallets?: number | null }>,
  ) => {
    const exit = await setCollections({
      payload: { tripNo: trip.tripNo, collections },
      reactivityKeys: collectionKeys,
    });
    if (Exit.isFailure(exit)) toast.error(describeExit(exit) ?? "Could not change the trip");
  };
  const keep = (c: TripCollection) => ({ poLineId: c.poLineId });
  const move = (from: number, to: number) => {
    const next = trip.collections.slice();
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    void save(next.map(keep));
  };

  if (trip.collections.length === 0)
    return (
      <p className="text-muted-foreground text-sm">
        Nothing to collect yet. Put PO lines on it from the collection schedule.
      </p>
    );
  return (
    <ol className="divide-y" aria-label={`Collections on ${label}`}>
      {trip.collections.map((c, i) => {
        const place = formatPlace(c.collectFrom)[0] ?? "";
        const newSupplier = i === 0 || trip.collections[i - 1]!.supplierCode !== c.supplierCode;
        return (
          <li key={c.poLineId} className="flex flex-wrap items-start gap-3 py-2">
            <span className="bg-muted flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium">
              {c.seq}
            </span>
            <div className="min-w-0 flex-1">
              <p className={cn("truncate", newSupplier ? "font-medium" : "text-muted-foreground")}>
                <SupplierLink code={c.supplierCode}>{c.supplierName}</SupplierLink>
                {place && <span className="text-muted-foreground font-normal"> · {place}</span>}
              </p>
              <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                <PurchaseOrderLink poNo={c.poNo}>{lineName(c)}</PurchaseOrderLink>
                <span>
                  {c.partNo ? <span className="font-mono">{c.partNo} </span> : null}
                  {c.description}
                </span>
                <span className="tabular">
                  {qty(c.outstandingQty > 0 ? c.outstandingQty : c.quantity)} {c.unitCode}
                </span>
                {c.dueOn && <span>due {date(c.dueOn)}</span>}
                {c.customerCode && (
                  <span>
                    for <CustomerLink code={c.customerCode}>{c.customerName}</CustomerLink>
                  </span>
                )}
                {c.outstandingQty === 0 && <span>received</span>}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {editable ? (
                <>
                  <Input
                    type="number"
                    min={1}
                    max={60}
                    className="h-8 w-16"
                    aria-label={`Pallets for ${lineName(c)}`}
                    defaultValue={c.pallets}
                    key={`${c.poLineId}-${c.pallets}`}
                    onBlur={(e) => {
                      const pallets = Number(e.currentTarget.value);
                      if (!Number.isInteger(pallets) || pallets < 1 || pallets > 60) return;
                      if (pallets === c.pallets) return;
                      void save(
                        trip.collections.map((o) =>
                          o.poLineId === c.poLineId ? { poLineId: o.poLineId, pallets } : keep(o),
                        ),
                      );
                    }}
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label={`Move ${lineName(c)} up`}
                    disabled={i === 0}
                    onClick={() => move(i, i - 1)}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label={`Move ${lineName(c)} down`}
                    disabled={i === trip.collections.length - 1}
                    onClick={() => move(i, i + 1)}
                  >
                    <ArrowDownIcon />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label={`Take ${lineName(c)} off ${label}`}
                    onClick={() => void save(trip.collections.filter((_, j) => j !== i).map(keep))}
                  >
                    <XIcon />
                  </Button>
                </>
              ) : (
                <span className="tabular text-sm">
                  {c.pallets} pallet{c.pallets === 1 ? "" : "s"}
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
