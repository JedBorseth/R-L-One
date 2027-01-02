import type { CalendarDay, CalendarDayClass, IsoDate } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { toast } from "sonner";
import { DialogHead } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { date, todayIso } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { calendarKey, setCalendarDayMutation } from "@/rpc/setup";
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

const CalendarDayForm = Schema.Struct({ machine: Schema.String, day: isoDay, ...dayFields });

interface CalendarDayValues {
  machine: string;
  day: string;
  hours: number | undefined;
  dayClass: CalendarDayClass;
  note: string;
}

/** Sets the hours of a day for the plant or one machine (`day` null), or changes an exception. */
export function CalendarDayDialog({
  open,
  day,
  machineCode,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly day: CalendarDay | null;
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
  const save = useSave(setCalendarDayMutation, [calendarKey]);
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
      const payload = {
        ...forMachine(value.machine),
        day: value.day as IsoDate,
        ...savedDay(value),
      };
      if (!(await save.run(payload))) return;
      toast.success(`${date(value.day)} saved for ${whose(value.machine)}`);
      onDone();
    },
  });
  const machineOptions = useMachineOptions(defaultValues.machine);

  return (
    <FormFrame
      noValidate
      framed
      form={form}
      head={
        <DialogHead framed title={isNew ? "Set a day's hours" : `Change ${date(day.day)}`}>
          {isNew
            ? "A holiday, a closed day, a short day or overtime. A machine's day overrides the plant's."
            : `Working hours for ${day.machineCode ?? "the whole plant"}. A machine's day overrides the plant's.`}
        </DialogHead>
      }
      error={save.error}
      onCancel={onDone}
      save="Save day"
    >
      {isNew && (
        <div className="grid gap-4 sm:grid-cols-[1fr_11rem]">
          <ChoiceBox of={form} name="machine" label="For" options={machineOptions} />
          <TextBox of={form} name="day" label="Day" type="date" />
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
        <form.AppField name="hours" listeners={hoursSetKind(form)}>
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
        <TextBox
          of={form}
          name="note"
          label="Note"
          placeholder="e.g. Christmas Day"
          autoComplete="off"
        />
      </div>
      <ChoiceBox
        of={form}
        name="dayClass"
        label="Kind of day"
        options={dayClassOptions}
        description="Closed days and holidays have no hours. A catch-up day is plannable by hand, but not counted when RL One suggests dates."
      />
    </FormFrame>
  );
}
