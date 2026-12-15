import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type CalendarDay, CalendarDayClass, type IsoDate } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { AlertCircleIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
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
import { date, todayIso } from "@/lib/format";
import { allMachinesAtom, calendarKey, setCalendarDayMutation } from "@/rpc/setup";

const PLANT = "__plant";

/** The classes a day can be set to, as the calendar names them. */
export const dayClassOptions: ReadonlyArray<{ value: CalendarDayClass; label: string }> = [
  { value: "closed", label: "Closed" },
  { value: "holiday", label: "Holiday" },
  { value: "short", label: "Short day" },
  { value: "normal", label: "Normal working day" },
  { value: "catch_up", label: "Catch-up or overtime" },
];

export const dayClassLabel = (dayClass: CalendarDayClass) =>
  dayClass === "normal"
    ? "Normal"
    : (dayClassOptions.find((o) => o.value === dayClass)?.label ?? dayClass);

/** A closed day or a holiday has no hours. */
export const isClosedClass = (dayClass: string) => dayClass === "closed" || dayClass === "holiday";

const CalendarDayForm = Schema.Struct({
  machine: Schema.String,
  day: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Choose a day" })),
  hours: Schema.Number.annotate({ message: "Enter the hours (0 for closed)" }).check(
    Schema.isBetween({ minimum: 0, maximum: 24 }, { message: "Use 0 to 24 hours" }),
  ),
  dayClass: CalendarDayClass,
  note: Schema.String,
});

interface CalendarDayValues {
  machine: string;
  day: string;
  hours: number | undefined;
  dayClass: CalendarDayClass;
  note: string;
}

/**
 * Set a day's working hours for the plant or one machine (`day` null), or change an
 * existing exception. 0 hours closes the day.
 */
export function CalendarDayDialog({
  open,
  day,
  machineCode,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly day: CalendarDay | null;
  /** Preselects the machine for a new exception (the page's machine filter). */
  readonly machineCode: string | undefined;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-md">
        {open && (
          <CalendarDayFormBody
            day={day}
            machineCode={machineCode}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CalendarDayFormBody({
  day,
  machineCode,
  onDone,
}: {
  readonly day: CalendarDay | null;
  readonly machineCode: string | undefined;
  readonly onDone: () => void;
}) {
  const setDay = useAtomSet(setCalendarDayMutation, { mode: "promiseExit" });
  const machines = AsyncResult.getOrElse(useAtomValue(allMachinesAtom), () => []);
  const [serverError, setServerError] = useState<string | null>(null);
  const isNew = day === null;

  const defaultValues: CalendarDayValues = day
    ? {
        machine: day.machineCode ?? PLANT,
        day: day.day,
        hours: day.hours,
        dayClass: day.dayClass,
        note: day.note,
      }
    : { machine: machineCode ?? PLANT, day: todayIso(), hours: 0, dayClass: "closed", note: "" };

  const form = useAppForm({
    defaultValues,
    validators: { onChange: Schema.toStandardSchemaV1(CalendarDayForm) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const exit = await setDay({
        payload: {
          ...(value.machine === PLANT ? {} : { machineCode: value.machine }),
          day: value.day as IsoDate,
          hours: isClosedClass(value.dayClass) ? 0 : (value.hours ?? 0),
          dayClass: value.dayClass,
          note: value.note.trim(),
        },
        reactivityKeys: [calendarKey],
      });
      if (Exit.isSuccess(exit)) {
        const who = value.machine === PLANT ? "the plant" : value.machine;
        toast.success(`${date(value.day)} saved for ${who}`);
        onDone();
      } else {
        setServerError(describeExit(exit));
      }
    },
  });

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
        <DialogTitle>{isNew ? "Set a day's hours" : `Change ${date(day.day)}`}</DialogTitle>
        <DialogDescription>
          {isNew
            ? "A holiday, a closed day, a short day or overtime. A machine's day overrides the plant's."
            : `Working hours for ${day.machineCode ?? "the whole plant"}. A machine's day overrides the plant's.`}
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-5 px-6 py-5">
        {isNew && (
          <div className="grid gap-4 sm:grid-cols-[1fr_11rem]">
            <form.AppField name="machine">
              {(f) => <f.SelectField label="For" options={machineOptions} />}
            </form.AppField>
            <form.AppField name="day">
              {(f) => <f.TextField label="Day" type="date" />}
            </form.AppField>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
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
            {(f) => (
              <f.NumberField
                label="Hours"
                min={0}
                max={24}
                step="any"
                description="0 closes the day."
              />
            )}
          </form.AppField>
          <form.AppField name="note">
            {(f) => (
              <f.TextField label="Note" placeholder="e.g. Christmas Day" autoComplete="off" />
            )}
          </form.AppField>
        </div>
        <form.AppField name="dayClass">
          {(f) => (
            <f.SelectField
              label="Kind of day"
              options={dayClassOptions}
              description="Closed days and holidays have no hours. A catch-up day is plannable by hand, but not counted when RL One suggests dates."
            />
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
        <form.AppForm>
          <form.SubmitButton>Save day</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
