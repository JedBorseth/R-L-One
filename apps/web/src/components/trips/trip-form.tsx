import { useAtomValue } from "@effect/atom-react";
import {
  type CollectionTrip,
  type IsoDate,
  type Trip,
  type Truck,
  tripLabel,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { toast } from "sonner";
import { DialogButtons, submits } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { Refusal } from "@/components/refusal";
import { driversAtom, trucksAtom } from "@/rpc/transport";

const USUAL = "__usual";
const NONE = "__none";

const Values = Schema.Struct({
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

/** What the form gives: no `driverCode` is the truck's usual driver, null is none yet. */
interface TripValues {
  readonly tripDate: IsoDate;
  readonly truckCode: string;
  readonly driverCode?: string | null;
  readonly departAt: string | null;
  readonly notes: string;
}

/** A trip's truck, driver, leaving time and notes, and with `asksDay` its day. */
export function TripForm<T extends Trip | CollectionTrip>({
  trip,
  date,
  asksDay = false,
  truckText,
  error,
  save,
  onSaved,
  onCancel,
}: {
  /** The one to change; null for a new one. */
  readonly trip: T | null;
  readonly date: string;
  readonly asksDay?: boolean;
  readonly truckText: (truck: Truck) => string;
  readonly error: string | null;
  readonly save: (values: TripValues) => Promise<{ readonly value: T } | undefined>;
  readonly onSaved: (trip: T) => void;
  readonly onCancel: () => void;
}) {
  const trucks = AsyncResult.getOrElse(useAtomValue(trucksAtom(false)), () => []);
  const drivers = AsyncResult.getOrElse(useAtomValue(driversAtom(false)), () => []);
  const form = useAppForm({
    defaultValues: {
      tripDate: date,
      truckCode: trip?.truckCode ?? "",
      driverCode: trip ? (trip.driverCode ?? NONE) : USUAL,
      departAt: trip?.departAt ?? "",
      notes: trip?.notes ?? "",
    },
    validators: { onChange: Schema.toStandardSchemaV1(Values) },
    onSubmit: async ({ value: { tripDate, truckCode, driverCode, departAt, notes } }) => {
      const saved = await save({
        tripDate: tripDate as IsoDate,
        truckCode,
        ...(driverCode === USUAL ? {} : { driverCode: driverCode === NONE ? null : driverCode }),
        departAt: departAt === "" ? null : departAt,
        notes: notes.trim(),
      });
      if (!saved) return;
      toast.success(`${tripLabel(saved.value.tripNo)} saved`);
      onSaved(saved.value);
    },
  });
  const truckOptions = trucks.map((t) => ({ value: t.code, label: truckText(t) }));
  if (trip && !trucks.some((t) => t.code === trip.truckCode))
    truckOptions.push({ value: trip.truckCode, label: trip.truckName });
  const driverOptions = [
    ...(trip ? [] : [{ value: USUAL, label: "The truck's usual driver" }]),
    { value: NONE, label: "No driver yet" },
    ...drivers.map((d) => ({ value: d.code, label: `${d.name} (${d.code})` })),
  ];
  if (trip?.driverCode && !drivers.some((d) => d.code === trip.driverCode))
    driverOptions.push({ value: trip.driverCode, label: trip.driverName ?? trip.driverCode });
  return (
    <form noValidate className="grid gap-4" onSubmit={submits(() => form.handleSubmit())}>
      {asksDay && (
        <form.AppField name="tripDate">
          {(f) => <f.TextField label="Day" type="date" />}
        </form.AppField>
      )}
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
      <DialogButtons onCancel={onCancel}>
        <form.AppForm>
          <form.SubmitButton>Save</form.SubmitButton>
        </form.AppForm>
      </DialogButtons>
    </form>
  );
}
