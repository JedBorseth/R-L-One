import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Driver, TransportSettings, Truck } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useState } from "react";
import { toast } from "sonner";
import {
  LocationField,
  LocationText,
  locationOf,
  locationText,
} from "@/components/delivery/location-field";
import { useAppForm } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
      const exit = await save({
        payload: {
          code: value.code.trim().toUpperCase(),
          name: value.name.trim(),
          mobile: value.mobile.trim(),
          email: value.email.trim() === "" ? null : value.email.trim().toLowerCase(),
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
});

export function TruckDialog({
  target,
  onOpenChange,
}: {
  readonly target: SetupTarget<Truck> | null;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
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
    },
    validators: { onChange: Schema.toStandardSchemaV1(TruckForm) },
    onSubmit: async ({ value }) => {
      setError(null);
      const exit = await save({
        payload: {
          code: value.code.trim().toUpperCase(),
          name: value.name.trim(),
          floorSpots: value.floorSpots ?? 0,
          maxWeightLb: value.maxWeightLb ?? 0,
          usualDriverCode: value.usualDriverCode === NO_DRIVER ? null : value.usualDriverCode,
          notes: value.notes.trim(),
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
  const form = useAppForm({
    defaultValues: {
      plant: locationText(settings.plantLocation),
      departAt: settings.departAt as string,
      averageKmh: settings.averageKmh as number | undefined,
      roadFactor: settings.roadFactor as number | undefined,
      stopMinutes: settings.stopMinutes as number | undefined,
      reloadMinutes: settings.reloadMinutes as number | undefined,
    },
    validators: { onChange: Schema.toStandardSchemaV1(SettingsForm) },
    onSubmit: async ({ value }) => {
      setError(null);
      const exit = await update({
        payload: {
          plantLocation: locationOf(value.plant),
          departAt: value.departAt,
          averageKmh: value.averageKmh ?? 50,
          roadFactor: value.roadFactor ?? 1.3,
          stopMinutes: Math.round(value.stopMinutes ?? 20),
          reloadMinutes: Math.round(value.reloadMinutes ?? 20),
        },
        reactivityKeys: [transportKey],
      });
      if (Exit.isSuccess(exit)) toast.success("Trip settings saved");
      else setError(describeExit(exit));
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
      <fieldset disabled={!canEdit} className="grid gap-4">
        <form.AppField name="plant">
          {() => <LocationField label="The plant on the map" />}
        </form.AppField>
        <div className="grid gap-4 sm:grid-cols-3">
          <form.AppField name="departAt">
            {(f) => <f.TextField label="First trip leaves" type="time" />}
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
