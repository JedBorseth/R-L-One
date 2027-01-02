import { useAtomValue } from "@effect/atom-react";
import type { Driver, Truck } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { DialogHead } from "@/components/dialog-parts";
import { useAppForm, useFormDirty } from "@/components/form";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { changedFields } from "@/lib/changed-fields";
import { useSave } from "@/lib/use-save";
import { driversAtom, saveDriverMutation, saveTruckMutation, transportKey } from "@/rpc/transport";
import { ChoiceBox, FormFrame, NumberBox, TextareaBox, TextBox, TickBox } from "./form-parts";

const CODE = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9 _./-]{1,20}$/, { message: "Up to 20 letters or digits" }),
);
const NAME = Schema.String.check(
  Schema.makeFilter((s: string) => s.trim() !== "", { message: "Enter a name" }),
);

/** `new` to add one, or the record to change. */
export type SetupTarget<T> = { readonly kind: "new" } | { readonly kind: "edit"; readonly row: T };

const rowOf = <T,>(target: SetupTarget<T> | null) => (target?.kind === "edit" ? target.row : null);

interface DialogProps<T> {
  readonly target: SetupTarget<T> | null;
  readonly onOpenChange: (open: boolean) => void;
}

interface FieldsProps<T> {
  readonly row: T | null;
  readonly onDone: () => void;
}

const upperCase = (typed: string) => typed.toUpperCase();

/** What is saved: all of a new one's `fields`, and only what was changed of another's. */
const savedFields = <T extends object>(code: string, fields: T, row: Partial<T> | null) => ({
  code: code.trim().toUpperCase(),
  ...(row === null ? { create: true, ...fields } : changedFields(fields, row)),
});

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

export function DriverDialog({ target, onOpenChange }: DialogProps<Driver>) {
  const row = rowOf(target);
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHead title={row ? `Edit driver ${row.code}` : "New driver"}>
          A driver signs in to driver mode with their work email.
        </DialogHead>
        {target && <DriverFields row={row} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function DriverFields({ row, onDone }: FieldsProps<Driver>) {
  const save = useSave(saveDriverMutation, [transportKey]);
  const form = useAppForm({
    defaultValues: {
      code: row?.code ?? "",
      name: row?.name ?? "",
      mobile: row?.mobile ?? "",
      email: row?.email ?? "",
    },
    validators: { onChange: Schema.toStandardSchemaV1(DriverForm) },
    onSubmit: async ({ value }) => {
      const fields = {
        name: value.name.trim(),
        mobile: value.mobile.trim(),
        email: value.email.trim() === "" ? null : value.email.trim().toLowerCase(),
      };
      const done = await save.run(savedFields(value.code, fields, row));
      if (!done) return;
      toast.success(`Driver ${done.value.name} saved`);
      onDone();
    },
  });
  useDirtyDialog(useFormDirty(form));
  return (
    <FormFrame
      noValidate
      className="grid gap-4"
      form={form}
      error={save.error}
      plain
      onCancel={onDone}
      save="Save"
    >
      <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
        <TextBox of={form} name="code" label="Code" disabled={row !== null} transform={upperCase} />
        <TextBox of={form} name="name" label="Name" />
      </div>
      <TextBox of={form} name="mobile" label="Mobile" type="tel" />
      <TextBox
        of={form}
        name="email"
        label="Work email"
        type="email"
        placeholder="name@rlpackaging.ca"
        description="Signing in with it opens driver mode on their own trips."
      />
    </FormFrame>
  );
}

const NO_DRIVER = "__none";

/** A number that `isRight`, or the message; one left empty is right only when it is `optional`. */
const number = (message: string, isRight: (n: number) => boolean, optional = false) =>
  Schema.UndefinedOr(Schema.Number).check(
    Schema.makeFilter((n) => ((n === undefined ? optional : isRight(n)) ? undefined : message)),
  );
const wholeBetween = (min: number, max: number) => (n: number) =>
  Number.isInteger(n) && n >= min && n <= max;
const palletSide = number("Inches, 1 to 200", wholeBetween(1, 200), true);

const TruckForm = Schema.Struct({
  code: CODE,
  name: NAME,
  floorSpots: number("A whole number of pallet spots, 1 to 60", wholeBetween(1, 60)),
  maxWeightLb: number("The most it may carry, in lb", (n) => n > 0),
  usualDriverCode: Schema.String,
  notes: Schema.String,
  registration: Schema.String.check(Schema.isMaxLength(20)),
  vehicleType: Schema.String.check(Schema.isMaxLength(40)),
  heightFt: number("Height in feet, 1 to 20", (n) => n >= 1 && n <= 20, true),
  grossWeightLb: number("Gross weight in lb", (n) => n > 0, true),
  tailLift: Schema.Boolean,
  rearLoading: Schema.Boolean,
  shortVehicle: Schema.Boolean,
  palletLengthIn: palletSide,
  palletWidthIn: palletSide,
  palletHeightIn: palletSide,
  stackHigh: number("1 to 4 high", wholeBetween(1, 4)),
});

export function TruckDialog({ target, onOpenChange }: DialogProps<Truck>) {
  const row = rowOf(target);
  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHead title={row ? `Edit truck ${row.code}` : "New truck"}>
          Trips are loaded up to its floor spots and weight, and start with its usual driver.
        </DialogHead>
        {target && <TruckFields row={row} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function TruckFields({ row, onDone }: FieldsProps<Truck>) {
  const save = useSave(saveTruckMutation, [transportKey]);
  const drivers = AsyncResult.getOrElse(useAtomValue(driversAtom(false)), () => []);
  const defaultValues: typeof TruckForm.Type = {
    code: row?.code ?? "",
    name: row?.name ?? "",
    floorSpots: row?.floorSpots,
    maxWeightLb: row?.maxWeightLb,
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
    stackHigh: row?.stackHigh ?? 1,
  };
  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(TruckForm) },
    onSubmit: async ({ value: { code, ...value } }) => {
      const fields = {
        ...value,
        name: value.name.trim(),
        floorSpots: value.floorSpots ?? 0,
        maxWeightLb: value.maxWeightLb ?? 0,
        usualDriverCode: value.usualDriverCode === NO_DRIVER ? null : value.usualDriverCode,
        notes: value.notes.trim(),
        registration: value.registration.trim(),
        vehicleType: value.vehicleType.trim(),
        heightFt: value.heightFt ?? null,
        grossWeightLb: value.grossWeightLb ?? null,
        palletLengthIn: value.palletLengthIn ?? null,
        palletWidthIn: value.palletWidthIn ?? null,
        palletHeightIn: value.palletHeightIn ?? null,
        stackHigh: value.stackHigh ?? 1,
      };
      const done = await save.run(savedFields(code, fields, row));
      if (!done) return;
      toast.success(`Truck ${done.value.name} saved`);
      onDone();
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
  const inches = { reads: "size", min: 1, step: "1" } as const;
  return (
    <FormFrame
      noValidate
      className="grid gap-4"
      form={form}
      error={save.error}
      plain
      onCancel={onDone}
      save="Save"
    >
      <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
        <TextBox of={form} name="code" label="Code" disabled={row !== null} transform={upperCase} />
        <TextBox of={form} name="name" label="Name" placeholder="24 ft straight truck" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <NumberBox
          of={form}
          name="floorSpots"
          label="Floor spots"
          min={1}
          step="1"
          description="Pallets on the floor"
        />
        <NumberBox of={form} name="maxWeightLb" label="Maximum weight (lb)" min={0} step="100" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextBox of={form} name="registration" label="Registration" transform={upperCase} />
        <TextBox of={form} name="vehicleType" label="Vehicle type" placeholder="Straight truck" />
        <NumberBox of={form} name="heightFt" label="Vehicle height (ft)" min={1} step="0.5" />
        <NumberBox
          of={form}
          name="grossWeightLb"
          label="Maximum gross weight (lb)"
          min={0}
          step="100"
        />
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">Pallet configuration</legend>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <NumberBox of={form} name="palletLengthIn" label="Length (in)" {...inches} />
          <NumberBox of={form} name="palletWidthIn" label="Width (in)" {...inches} />
          <NumberBox of={form} name="palletHeightIn" label="Height (in)" {...inches} />
          <NumberBox of={form} name="stackHigh" label="Stacked high" min={1} max={4} step="1" />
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
        <TickBox of={form} name="tailLift" label="Tail lift" />
        <TickBox of={form} name="shortVehicle" label="Short vehicle" />
        <TickBox of={form} name="rearLoading" label="Rear loading" />
      </fieldset>
      <ChoiceBox
        of={form}
        name="usualDriverCode"
        label="Usual driver"
        options={driverOptions}
        description="New trips on this truck start with this driver."
      />
      <TextareaBox of={form} name="notes" label="Notes" rows={2} />
    </FormFrame>
  );
}
