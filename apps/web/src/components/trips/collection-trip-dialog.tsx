import { type CollectionTrip, tripLabel, truckPallets } from "@rl-one/domain";
import { useSave } from "@/lib/use-save";
import {
  collectionKeys,
  createCollectionTripMutation,
  updateCollectionTripMutation,
} from "@/rpc/collection-trips";
import type { CollectionTripTarget } from "./collection-trip";
import { FormDialog } from "./form-dialog";
import { TripForm } from "./trip-form";

interface Props {
  readonly onOpenChange: (open: boolean) => void;
  readonly onSaved?: (trip: CollectionTrip) => void;
}

export function CollectionTripDialog({
  target,
  ...rest
}: Props & { readonly target: CollectionTripTarget | null }) {
  return (
    <FormDialog
      open={target !== null}
      onOpenChange={rest.onOpenChange}
      title={
        target?.kind === "edit" ? `Edit ${tripLabel(target.trip.tripNo)}` : "New collection trip"
      }
      about="A run to fetch goods from suppliers. A new trip starts with the truck's usual driver."
    >
      {target && <Fields target={target} {...rest} />}
    </FormDialog>
  );
}

function Fields({
  target,
  onOpenChange,
  onSaved,
}: Props & { readonly target: CollectionTripTarget }) {
  const create = useSave(createCollectionTripMutation, collectionKeys);
  const update = useSave(updateCollectionTripMutation, collectionKeys);
  const trip = target.kind === "edit" ? target.trip : null;
  return (
    <TripForm
      trip={trip}
      date={target.kind === "new" ? target.date : target.trip.tripDate}
      asksDay
      truckText={(t) => `${t.name} (${truckPallets(t)} pallets)`}
      error={create.error ?? update.error}
      save={(values) =>
        trip ? update.run({ tripNo: trip.tripNo, ...values }) : create.run(values)
      }
      onSaved={(saved) => {
        onOpenChange(false);
        onSaved?.(saved);
      }}
      onCancel={() => onOpenChange(false)}
    />
  );
}
