import type { CalendarDayClass, IsoDate } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { toast } from "sonner";
import { DialogHead } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { date, todayIso } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { calendarKey, clearCalendarDaysMutation, setCalendarDaysMutation } from "@/rpc/setup";
import {
  dayFields,
  forMachine,
  hoursSetKind,
  isoDay,
  PLANT,
  savedDay,
  useMachineOptions,
  whose,
} from "./calendar-parts";
import { dayClassOptions } from "./day-class";
import { ChoiceBox, FormFrame, TextBox } from "./form-parts";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const RangeForm = Schema.Struct({
  machine: Schema.String,
  from: isoDay,
  to: isoDay,
  weekdays: Schema.Array(Schema.Number).check(
    Schema.isMinLength(1, { message: "Choose at least one weekday" }),
  ),
  ...dayFields,
});

interface RangeValues {
  machine: string;
  from: string;
  to: string;
  weekdays: ReadonlyArray<number>;
  hours: number | undefined;
  dayClass: CalendarDayClass;
  note: string;
}

const daysCount = (days: number) => `${days} day${days === 1 ? "" : "s"}`;

/**
 * Sets every chosen weekday in a stretch of days (OrderlineBOX's whole-year calendar), or clears
 * them.
 */
export function CalendarRangeDialog({
  open,
  machineCode,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly machineCode: string | undefined;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-lg">
        {open && <RangeFormBody machineCode={machineCode} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function RangeFormBody({
  machineCode,
  onDone,
}: {
  readonly machineCode: string | undefined;
  readonly onDone: () => void;
}) {
  const save = useSave(setCalendarDaysMutation, [calendarKey]);
  const clear = useSave(clearCalendarDaysMutation, [calendarKey]);
  const today = todayIso();

  const defaultValues: RangeValues = {
    machine: machineCode ?? PLANT,
    from: today,
    to: today,
    weekdays: [1, 2, 3, 4, 5],
    hours: 0,
    dayClass: "closed",
    note: "",
  };

  const range = (value: RangeValues) => ({
    ...forMachine(value.machine),
    from: value.from as IsoDate,
    to: value.to as IsoDate,
  });
  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(RangeForm) },
    onSubmit: async ({ value }) => {
      clear.refuse(null);
      const done = await save.run({
        ...range(value),
        weekdays: [...value.weekdays],
        ...savedDay(value),
      });
      if (!done) return;
      toast.success(`${daysCount(done.value.days)} set for ${whose(value.machine)}`);
      onDone();
    },
  });

  const onClear = async () => {
    const value = form.state.values;
    save.refuse(null);
    const done = await clear.run(range(value));
    if (!done) return;
    toast.success(
      `${daysCount(done.value.days)} from ${date(value.from)} to ${date(value.to)} follow the working week again for ${whose(value.machine)}`,
    );
    onDone();
  };

  const wholeYear = () => {
    const year = (form.state.values.from || today).slice(0, 4);
    form.setFieldValue("from", `${year}-01-01`);
    form.setFieldValue("to", `${year}-12-31`);
  };

  const machineOptions = useMachineOptions(defaultValues.machine);

  return (
    <FormFrame
      noValidate
      framed
      form={form}
      head={
        <DialogHead framed title="Set a range of days">
          A shutdown, a year of short Fridays or Saturday shifts: every chosen weekday in the range,
          up to a year. A machine's days override the plant's.
        </DialogHead>
      }
      error={save.error ?? clear.error}
      onCancel={onDone}
      buttons={
        <Button variant="outline" onClick={onClear} disabled={clear.busy}>
          Clear these days
        </Button>
      }
      save="Set days"
    >
      <ChoiceBox of={form} name="machine" label="For" options={machineOptions} />
      <div className="grid items-end gap-4 sm:grid-cols-[1fr_1fr_auto]">
        <TextBox of={form} name="from" label="From" type="date" />
        <TextBox of={form} name="to" label="To" type="date" />
        <Button variant="outline" onClick={wholeYear}>
          Whole year
        </Button>
      </div>
      <form.Field name="weekdays">
        {(field) => (
          <FieldSet>
            <FieldLegend variant="label">Weekdays</FieldLegend>
            <div className="flex flex-wrap gap-4">
              {WEEKDAYS.map((name, i) => {
                const weekday = i + 1;
                const id = `range-weekday-${weekday}`;
                const others = field.state.value.filter((v) => v !== weekday);
                return (
                  <div key={name} className="flex items-center gap-2">
                    <Checkbox
                      id={id}
                      checked={field.state.value.includes(weekday)}
                      onCheckedChange={(next) =>
                        field.handleChange(next === true ? [...others, weekday].sort() : others)
                      }
                    />
                    <Label htmlFor={id} className="font-normal">
                      {name}
                    </Label>
                  </div>
                );
              })}
            </div>
            {field.state.meta.errors.length > 0 && (
              <p className="text-destructive text-sm">Choose at least one weekday</p>
            )}
          </FieldSet>
        )}
      </form.Field>
      <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
        <ChoiceBox of={form} name="dayClass" label="Kind of day" options={dayClassOptions} />
        <form.AppField name="hours" listeners={hoursSetKind(form)}>
          {(f) => <f.NumberField label="Hours" min={0} max={24} step="any" />}
        </form.AppField>
      </div>
      <TextBox
        of={form}
        name="note"
        label="Note"
        placeholder="e.g. Summer shutdown"
        autoComplete="off"
      />
    </FormFrame>
  );
}
