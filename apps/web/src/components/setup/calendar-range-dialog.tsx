import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { CalendarDayClass, type IsoDate } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useAppForm } from "@/components/form";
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
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { Label } from "@/components/ui/label";
import { describeExit } from "@/lib/errors";
import { date, todayIso } from "@/lib/format";
import {
  allMachinesAtom,
  calendarKey,
  clearCalendarDaysMutation,
  setCalendarDaysMutation,
} from "@/rpc/setup";
import { dayClassOptions, isClosedClass } from "./calendar-day-dialog";

const PLANT = "__plant";
const WEEKDAYS = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 7, label: "Sun" },
];

const isoDay = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Choose a day" }),
);

const RangeForm = Schema.Struct({
  machine: Schema.String,
  from: isoDay,
  to: isoDay,
  weekdays: Schema.Array(Schema.Number).check(
    Schema.isMinLength(1, { message: "Choose at least one weekday" }),
  ),
  hours: Schema.Number.annotate({ message: "Enter the hours (0 for closed)" }).check(
    Schema.isBetween({ minimum: 0, maximum: 24 }, { message: "Use 0 to 24 hours" }),
  ),
  dayClass: CalendarDayClass,
  note: Schema.String,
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

/**
 * Sets many days at once (OrderlineBOX's whole-year calendar): every chosen weekday from one
 * day to another, up to a year, for the plant or one machine. Or clears them, so they follow
 * the working week again.
 */
export function CalendarRangeDialog({
  open,
  machineCode,
  onOpenChange,
}: {
  readonly open: boolean;
  /** Preselects the machine (the page's machine filter). */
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
  const setDays = useAtomSet(setCalendarDaysMutation, { mode: "promiseExit" });
  const clearDays = useAtomSet(clearCalendarDaysMutation, { mode: "promiseExit" });
  const machines = AsyncResult.getOrElse(useAtomValue(allMachinesAtom), () => []);
  const [serverError, setServerError] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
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
  const who = (machine: string) => (machine === PLANT ? "the plant" : machine);

  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(RangeForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const exit = await setDays({
        payload: {
          ...(value.machine === PLANT ? {} : { machineCode: value.machine }),
          from: value.from as IsoDate,
          to: value.to as IsoDate,
          weekdays: [...value.weekdays],
          hours: isClosedClass(value.dayClass) ? 0 : (value.hours ?? 0),
          dayClass: value.dayClass,
          note: value.note.trim(),
        },
        reactivityKeys: [calendarKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(
          `${exit.value.days} day${exit.value.days === 1 ? "" : "s"} set for ${who(value.machine)}`,
        );
        onDone();
      } else {
        setServerError(describeExit(exit));
      }
    },
  });

  const onClear = async () => {
    const value = form.state.values;
    setServerError(null);
    setClearing(true);
    const exit = await clearDays({
      payload: {
        ...(value.machine === PLANT ? {} : { machineCode: value.machine }),
        from: value.from as IsoDate,
        to: value.to as IsoDate,
      },
      reactivityKeys: [calendarKey],
    });
    setClearing(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        `${exit.value.days} day${exit.value.days === 1 ? "" : "s"} from ${date(value.from)} to ${date(value.to)} follow the working week again for ${who(value.machine)}`,
      );
      onDone();
    } else {
      setServerError(describeExit(exit));
    }
  };

  const wholeYear = () => {
    const year = (form.state.values.from || today).slice(0, 4);
    form.setFieldValue("from", `${year}-01-01`);
    form.setFieldValue("to", `${year}-12-31`);
  };

  const machineOptions = [
    { value: PLANT, label: "The whole plant" },
    ...machines
      .filter((m) => m.active || m.code === defaultValues.machine)
      .map((m) => ({ value: m.code, label: `${m.code} · ${m.description}` })),
  ];

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>Set a range of days</DialogTitle>
        <DialogDescription>
          A shutdown, a year of short Fridays or Saturday shifts: every chosen weekday in the range,
          up to a year. A machine's days override the plant's.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-5 px-6 py-5">
        <form.AppField name="machine">
          {(f) => <f.SelectField label="For" options={machineOptions} />}
        </form.AppField>
        <div className="grid items-end gap-4 sm:grid-cols-[1fr_1fr_auto]">
          <form.AppField name="from">
            {(f) => <f.TextField label="From" type="date" />}
          </form.AppField>
          <form.AppField name="to">{(f) => <f.TextField label="To" type="date" />}</form.AppField>
          <Button type="button" variant="outline" onClick={wholeYear}>
            Whole year
          </Button>
        </div>
        <form.Field name="weekdays">
          {(field) => (
            <FieldSet>
              <FieldLegend variant="label">Weekdays</FieldLegend>
              <div className="flex flex-wrap gap-4">
                {WEEKDAYS.map((d) => {
                  const id = `range-weekday-${d.value}`;
                  return (
                    <div key={d.value} className="flex items-center gap-2">
                      <Checkbox
                        id={id}
                        checked={field.state.value.includes(d.value)}
                        onCheckedChange={(next) =>
                          field.handleChange(
                            next === true
                              ? [...field.state.value, d.value].sort()
                              : field.state.value.filter((v) => v !== d.value),
                          )
                        }
                      />
                      <Label htmlFor={id} className="font-normal">
                        {d.label}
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
          <form.AppField name="dayClass">
            {(f) => <f.SelectField label="Kind of day" options={dayClassOptions} />}
          </form.AppField>
          <form.AppField
            name="hours"
            listeners={{
              // Hours set the kind of day unless staff choose it: 0 is closed, hours on a
              // closed day make it a short day.
              onChange: ({ value }) => {
                const kind = form.getFieldValue("dayClass");
                if ((value ?? 0) > 0 && isClosedClass(kind))
                  form.setFieldValue("dayClass", "short");
                if ((value ?? 0) <= 0 && !isClosedClass(kind))
                  form.setFieldValue("dayClass", "closed");
              },
            }}
          >
            {(f) => <f.NumberField label="Hours" min={0} max={24} step="any" />}
          </form.AppField>
        </div>
        <form.AppField name="note">
          {(f) => (
            <f.TextField label="Note" placeholder="e.g. Summer shutdown" autoComplete="off" />
          )}
        </form.AppField>

        {serverError && (
          <div
            role="alert"
            className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
          >
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
            {serverError}
          </div>
        )}
      </div>

      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="button" variant="outline" onClick={onClear} disabled={clearing}>
          Clear these days
        </Button>
        <form.AppForm>
          <form.SubmitButton>Set days</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
