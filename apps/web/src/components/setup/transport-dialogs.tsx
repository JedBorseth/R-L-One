import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Driver, TransportSettings, Truck } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import {
  LocationField,
  LocationText,
  locationOf,
  locationText,
} from "@/components/delivery/location-field";
import { useAppForm, useFormDirty } from "@/components/form";
import { SavedFormGuard, useSavedValues } from "@/components/saved-form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { changedFields } from "@/lib/changed-fields";
import { describeExit } from "@/lib/errors";
import {
  driversAtom,
  saveDriverMutation,
  saveTruckMutation,
  transportKey,
  updateTransportSettingsMutation,
} from "@/rpc/transport";

const CODE = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9 _./-]{1,20}$/, { message: "Up to 20 letters or digits" }),
);
const NAME = Schema.String.check(
  Schema.makeFilter((s: string) => s.trim() !== "", { message: "Enter a name" }),
);

/** `new` to add one, or the record to change. */
export type SetupTarget<T> = { readonly kind: "new" } | { readonly kind: "edit"; readonly row: T };

function ErrorLine({ message }: { readonly message: string | null }) {
  return message ? (
    <p role="alert" className="text-destructive text-sm">
      {message}
    </p>
  ) : null;
}

// Drivers ----------------------------------------------------------------------------------

const DriverForm = Schema.Struct({
  code: CODE,
  name: NAME,
  mobile: Schema.String,
  email: Schema.String.check(
    Schema.isPattern(/^$|^[^\s@]+@rlpackaging\.ca$/i, {
      message: "Their @rlpackaging.ca email, or leave it empty",
    }),
  ),
});

export function DriverDialog({
  target,
  onOpenChange,
}: {
  readonly target: SetupTarget<Driver> | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {target?.kind === "edit" ? `Edit driver ${target.row.code}` : "New driver"}
          </DialogTitle>
          <DialogDescription>
            A driver signs in to driver mode with their work email.
          </DialogDescription>
        </DialogHeader>
        {target && <DriverFields target={target} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function DriverFields({
  target,
  onDone,
}: {
  readonly target: SetupTarget<Driver>;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(saveDriverMutation, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);
  const row = target.kind === "edit" ? target.row : null;
  const form = useAppForm({
    defaultValues: {
      code: row?.code ?? "",
      name: row?.name ?? "",
      mobile: row?.mobile ?? "",
      email: row?.email ?? "",
    },
    validators: { onChange: Schema.toStandardSchemaV1(DriverForm) },
    onSubmit: async ({ value }) => {
      setError(null);
      const fields = {
        name: value.name.trim(),
        mobile: value.mobile.trim(),
        email: value.email.trim() === "" ? null : value.email.trim().toLowerCase(),
      };
      const exit = await save({
        payload: {
          code: value.code.trim().toUpperCase(),
          ...(row === null ? { create: true, ...fields } : changedFields(fields, row)),
        },
        reactivityKeys: [transportKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Driver ${exit.value.name} saved`);
        onDone();
      } else {
        setError(describeExit(exit));
      }
    },
  });
  useDirtyDialog(useFormDirty(form));
  return (
    <form
      noValidate
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
        <form.AppField name="code">
          {(f) => (
            <f.TextField label="Code" disabled={row !== null} transform={(v) => v.toUpperCase()} />
          )}
        </form.AppField>
        <form.AppField name="name">{(f) => <f.TextField label="Name" />}</form.AppField>
      </div>
      <form.AppField name="mobile">
        {(f) => <f.TextField label="Mobile" type="tel" />}
      </form.AppField>
      <form.AppField name="email">
        {(f) => (
          <f.TextField
            label="Work email"
            type="email"
            placeholder="name@rlpackaging.ca"
            description="Signing in with it opens driver mode on their own trips."
          />
        )}
      </form.AppField>
      <ErrorLine message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

// Trucks -----------------------------------------------------------------------------------

const NO_DRIVER = "__none";

const TruckForm = Schema.Struct({
  code: CODE,
  name: NAME,
  floorSpots: Schema.UndefinedOr(Schema.Number).check(
    Schema.makeFilter((n) =>
      n !== undefined && Number.isInteger(n) && n >= 1 && n <= 60
        ? undefined
        : "A whole number of pallet spots, 1 to 60",
    ),
  ),
  maxWeightLb: Schema.UndefinedOr(Schema.Number).check(
    Schema.makeFilter((n) =>
      n !== undefined && n > 0 ? undefined : "The most it may carry, in lb",
    ),
  ),
  usualDriverCode: Schema.String,
  notes: Schema.String,
  registration: Schema.String.check(Schema.isMaxLength(20)),
  vehicleType: Schema.String.check(Schema.isMaxLength(40)),
  heightFt: optionalBetween(1, 20, "Height in feet, 1 to 20"),
  grossWeightLb: Schema.UndefinedOr(Schema.Number).check(
    Schema.makeFilter((n) => (n === undefined || n > 0 ? undefined : "Gross weight in lb")),
  ),
  tailLift: Schema.Boolean,
  rearLoading: Schema.Boolean,
  shortVehicle: Schema.Boolean,
  palletLengthIn: optionalBetween(1, 200, "Inches, 1 to 200", true),
  palletWidthIn: optionalBetween(1, 200, "Inches, 1 to 200", true),
  palletHeightIn: optionalBetween(1, 200, "Inches, 1 to 200", true),
  stackHigh: Schema.UndefinedOr(Schema.Number).check(
    Schema.makeFilter((n) =>
      n !== undefined && Number.isInteger(n) && n >= 1 && n <= 4 ? undefined : "1 to 4 high",
    ),
  ),
});

/** An optional number between `min` and `max` (whole when `whole`). */
function optionalBetween(min: number, max: number, message: string, whole = false) {
  return Schema.UndefinedOr(Schema.Number).check(
    Schema.makeFilter((n) =>
      n === undefined || (n >= min && n <= max && (!whole || Number.isInteger(n)))
        ? undefined
        : message,
    ),
  );
}

export function TruckDialog({
  target,
  onOpenChange,
}: {
  readonly target: SetupTarget<Truck> | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {target?.kind === "edit" ? `Edit truck ${target.row.code}` : "New truck"}
          </DialogTitle>
          <DialogDescription>
            Trips are loaded up to its floor spots and weight, and start with its usual driver.
          </DialogDescription>
        </DialogHeader>
        {target && <TruckFields target={target} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function TruckFields({
  target,
  onDone,
}: {
  readonly target: SetupTarget<Truck>;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(saveTruckMutation, { mode: "promiseExit" });
  const drivers = AsyncResult.getOrElse(useAtomValue(driversAtom(false)), () => []);
  const [error, setError] = useState<string | null>(null);
  const row = target.kind === "edit" ? target.row : null;
  const form = useAppForm({
    defaultValues: {
      code: row?.code ?? "",
      name: row?.name ?? "",
      floorSpots: row?.floorSpots as number | undefined,
      maxWeightLb: row?.maxWeightLb as number | undefined,
      usualDriverCode: row?.usualDriverCode ?? NO_DRIVER,
      notes: row?.notes ?? "",
      registration: row?.registration ?? "",
      vehicleType: row?.vehicleType ?? "",
      heightFt: row?.heightFt ?? undefined,
      grossWeightLb: row?.grossWeightLb ?? undefined,
      tailLift: row?.tailLift ?? false,
      rearLoading: row?.rearLoading ?? false,
      shortVehicle: row?.shortVehicle ?? false,
      palletLengthIn: row?.palletLengthIn ?? undefined,
      palletWidthIn: row?.palletWidthIn ?? undefined,
      palletHeightIn: row?.palletHeightIn ?? undefined,
      stackHigh: (row?.stackHigh ?? 1) as number | undefined,
    } as {
      code: string;
      name: string;
      floorSpots: number | undefined;
      maxWeightLb: number | undefined;
      usualDriverCode: string;
      notes: string;
      registration: string;
      vehicleType: string;
      heightFt: number | undefined;
      grossWeightLb: number | undefined;
      tailLift: boolean;
      rearLoading: boolean;
      shortVehicle: boolean;
      palletLengthIn: number | undefined;
      palletWidthIn: number | undefined;
      palletHeightIn: number | undefined;
      stackHigh: number | undefined;
    },
    validators: { onChange: Schema.toStandardSchemaV1(TruckForm) },
    onSubmit: async ({ value }) => {
      setError(null);
      const fields = {
        name: value.name.trim(),
        floorSpots: value.floorSpots ?? 0,
        maxWeightLb: value.maxWeightLb ?? 0,
        usualDriverCode: value.usualDriverCode === NO_DRIVER ? null : value.usualDriverCode,
        notes: value.notes.trim(),
        registration: value.registration.trim(),
        vehicleType: value.vehicleType.trim(),
        heightFt: value.heightFt ?? null,
        grossWeightLb: value.grossWeightLb ?? null,
        tailLift: value.tailLift,
        rearLoading: value.rearLoading,
        shortVehicle: value.shortVehicle,
        palletLengthIn: value.palletLengthIn ?? null,
        palletWidthIn: value.palletWidthIn ?? null,
        palletHeightIn: value.palletHeightIn ?? null,
        stackHigh: value.stackHigh ?? 1,
      };
      const exit = await save({
        payload: {
          code: value.code.trim().toUpperCase(),
          ...(row === null ? { create: true, ...fields } : changedFields(fields, row)),
        },
        reactivityKeys: [transportKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(`Truck ${exit.value.name} saved`);
        onDone();
      } else {
        setError(describeExit(exit));
      }
    },
  });
  useDirtyDialog(useFormDirty(form));
  const driverOptions = [
    { value: NO_DRIVER, label: "No usual driver" },
    ...drivers.map((d) => ({ value: d.code, label: `${d.name} (${d.code})` })),
    ...(row?.usualDriverCode && !drivers.some((d) => d.code === row.usualDriverCode)
      ? [{ value: row.usualDriverCode, label: row.usualDriverName ?? row.usualDriverCode }]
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
      <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
        <form.AppField name="code">
          {(f) => (
            <f.TextField label="Code" disabled={row !== null} transform={(v) => v.toUpperCase()} />
          )}
        </form.AppField>
        <form.AppField name="name">
          {(f) => <f.TextField label="Name" placeholder="24 ft straight truck" />}
        </form.AppField>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <form.AppField name="floorSpots">
          {(f) => (
            <f.NumberField
              label="Floor spots"
              min={1}
              step="1"
              description="Pallets on the floor"
            />
          )}
        </form.AppField>
        <form.AppField name="maxWeightLb">
          {(f) => <f.NumberField label="Maximum weight (lb)" min={0} step="100" />}
        </form.AppField>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <form.AppField name="registration">
          {(f) => <f.TextField label="Registration" transform={(v) => v.toUpperCase()} />}
        </form.AppField>
        <form.AppField name="vehicleType">
          {(f) => <f.TextField label="Vehicle type" placeholder="Straight truck" />}
        </form.AppField>
        <form.AppField name="heightFt">
          {(f) => <f.NumberField label="Vehicle height (ft)" min={1} step="0.5" />}
        </form.AppField>
        <form.AppField name="grossWeightLb">
          {(f) => <f.NumberField label="Maximum gross weight (lb)" min={0} step="100" />}
        </form.AppField>
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Pallet configuration</legend>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <form.AppField name="palletLengthIn">
            {(f) => <f.NumberField reads="size" label="Length (in)" min={1} step="1" />}
          </form.AppField>
          <form.AppField name="palletWidthIn">
            {(f) => <f.NumberField reads="size" label="Width (in)" min={1} step="1" />}
          </form.AppField>
          <form.AppField name="palletHeightIn">
            {(f) => <f.NumberField reads="size" label="Height (in)" min={1} step="1" />}
          </form.AppField>
          <form.AppField name="stackHigh">
            {(f) => <f.NumberField label="Stacked high" min={1} max={4} step="1" />}
          </form.AppField>
        </div>
        <form.Subscribe selector={(state) => [state.values.floorSpots, state.values.stackHigh]}>
          {([spots, high]) => (
            <p className="text-muted-foreground text-xs">
              {spots && high
                ? `Takes ${spots * high} pallets: ${spots} on the floor, ${high} high.`
                : "Floor spots times how many high its pallets stack."}
            </p>
          )}
        </form.Subscribe>
      </fieldset>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Delivery restrictions it meets</legend>
        <form.AppField name="tailLift">
          {(f) => <f.CheckboxField label="Tail lift" />}
        </form.AppField>
        <form.AppField name="shortVehicle">
          {(f) => <f.CheckboxField label="Short vehicle" />}
        </form.AppField>
        <form.AppField name="rearLoading">
          {(f) => <f.CheckboxField label="Rear loading" />}
        </form.AppField>
      </fieldset>
      <form.AppField name="usualDriverCode">
        {(f) => (
          <f.SelectField
            label="Usual driver"
            options={driverOptions}
            description="New trips on this truck start with this driver."
          />
        )}
      </form.AppField>
      <form.AppField name="notes">
        {(f) => <f.TextareaField label="Notes" rows={2} />}
      </form.AppField>
      <ErrorLine message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}

// Trip timings -----------------------------------------------------------------------------

const range = (min: number, max: number, message: string) =>
  Schema.UndefinedOr(Schema.Number).check(
    Schema.makeFilter((n) => (n !== undefined && n >= min && n <= max ? undefined : message)),
  );

const SettingsForm = Schema.Struct({
  plant: LocationText,
  departAt: Schema.String.check(
    Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "A time like 07:30" }),
  ),
  averageKmh: range(5, 120, "Between 5 and 120 km/h"),
  roadFactor: range(1, 3, "Between 1 and 3"),
  stopMinutes: range(0, 240, "0 to 240 minutes"),
  reloadMinutes: range(0, 240, "0 to 240 minutes"),
  dayEndsAt: Schema.String.check(
    Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "A time like 17:00" }),
  ),
});

interface SettingsValues {
  plant: string;
  departAt: string;
  averageKmh: number | undefined;
  roadFactor: number | undefined;
  stopMinutes: number | undefined;
  reloadMinutes: number | undefined;
  dayEndsAt: string;
}

const settingsValues = (settings: TransportSettings): SettingsValues => ({
  plant: locationText(settings.plantLocation),
  departAt: settings.departAt,
  averageKmh: settings.averageKmh,
  roadFactor: settings.roadFactor,
  stopMinutes: settings.stopMinutes,
  reloadMinutes: settings.reloadMinutes,
  dayEndsAt: settings.dayEndsAt,
});

const settingsFields = (value: SettingsValues) => ({
  plantLocation: locationOf(value.plant),
  departAt: value.departAt,
  averageKmh: value.averageKmh ?? 50,
  roadFactor: value.roadFactor ?? 1.3,
  stopMinutes: Math.round(value.stopMinutes ?? 20),
  reloadMinutes: Math.round(value.reloadMinutes ?? 20),
  dayEndsAt: value.dayEndsAt,
});

/** Where trips start and how they are timed, edited in place on Setup > Transport. */
export function TransportSettingsForm({
  settings,
  canEdit,
}: {
  readonly settings: TransportSettings;
  readonly canEdit: boolean;
}) {
  const update = useAtomSet(updateTransportSettingsMutation, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);
  const values = useSavedValues(settingsValues(settings));
  const form = useAppForm({
    defaultValues: values.opened,
    validators: { onChange: Schema.toStandardSchemaV1(SettingsForm) },
    onSubmit: async ({ value }) => {
      setError(null);
      const exit = await update({
        payload: changedFields(settingsFields(value), settingsFields(values.opened)),
        reactivityKeys: [transportKey],
      });
      if (Exit.isSuccess(exit)) {
        values.accept(form, settingsValues(exit.value));
        toast.success("Trip settings saved");
      } else setError(describeExit(exit));
    },
  });
  return (
    <form
      noValidate
      className="grid max-w-2xl gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <SavedFormGuard form={form} values={values} what="The trip settings have" />
      <fieldset disabled={!canEdit} className="grid gap-4">
        <form.AppField name="plant">
          {() => <LocationField label="The plant on the map" />}
        </form.AppField>
        <div className="grid gap-4 sm:grid-cols-3">
          <form.AppField name="departAt">
            {(f) => <f.TextField label="First trip leaves" type="time" />}
          </form.AppField>
          <form.AppField name="dayEndsAt">
            {(f) => (
              <f.TextField
                label="Trucks back by"
                type="time"
                description="A trip past this is warned of"
              />
            )}
          </form.AppField>
          <form.AppField name="stopMinutes">
            {(f) => <f.NumberField label="Minutes at each stop" min={0} step="1" />}
          </form.AppField>
          <form.AppField name="reloadMinutes">
            {(f) => <f.NumberField label="Minutes to reload" min={0} step="1" />}
          </form.AppField>
          <form.AppField name="averageKmh">
            {(f) => <f.NumberField label="Average speed (km/h)" min={5} step="1" />}
          </form.AppField>
          <form.AppField name="roadFactor">
            {(f) => (
              <f.NumberField
                label="Road factor"
                min={1}
                step="0.05"
                description="Road km per straight-line km"
              />
            )}
          </form.AppField>
        </div>
      </fieldset>
      <p className="text-muted-foreground text-sm">
        Drive times are estimates from straight-line distance. Google Maps gives the driver the real
        route and traffic.
      </p>
      <ErrorLine message={error} />
      {canEdit && (
        <div>
          <form.AppForm>
            <form.SubmitButton>Save trip settings</form.SubmitButton>
          </form.AppForm>
        </div>
      )}
    </form>
  );
}
