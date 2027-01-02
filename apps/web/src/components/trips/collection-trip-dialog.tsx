import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type CollectionTrip, type IsoDate, tripLabel, truckPallets } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { Refusal } from "@/components/refusal";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { describeExit } from "@/lib/errors";
import {
  collectionKeys,
  createCollectionTripMutation,
  updateCollectionTripMutation,
} from "@/rpc/collection-trips";
import { driversAtom, trucksAtom } from "@/rpc/transport";
import type { CollectionTripTarget } from "./collection-trip";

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
        <DialogHead
          title={
            target?.kind === "edit"
              ? `Edit ${tripLabel(target.trip.tripNo)}`
              : "New collection trip"
          }
        >
          A run to fetch goods from suppliers. A new trip starts with the truck's usual driver.
        </DialogHead>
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
    <form noValidate className="grid gap-4" onSubmit={submits(() => form.handleSubmit())}>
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
      <Refusal message={error} plain />
      <DialogButtons onCancel={() => onDone()}>
        <form.AppForm>
          <form.SubmitButton>Save</form.SubmitButton>
        </form.AppForm>
      </DialogButtons>
    </form>
  );
}
