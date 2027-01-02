import { useAtomValue } from "@effect/atom-react";
import { CalendarDayClass } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { allMachinesAtom } from "@/rpc/setup";
import { isClosedClass } from "./day-class";

/** What the two dialogs that set days on the production calendar share. */

export const PLANT = "__plant";

export const isoDay = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/, { message: "Choose a day" }),
);

export const dayHours = Schema.Number.annotate({ message: "Enter the hours (0 for closed)" }).check(
  Schema.isBetween({ minimum: 0, maximum: 24 }, { message: "Use 0 to 24 hours" }),
);

export const dayFields = { hours: dayHours, dayClass: CalendarDayClass, note: Schema.String };

export const savedDay = (value: {
  readonly hours: number | undefined;
  readonly dayClass: CalendarDayClass;
  readonly note: string;
}) => ({
  hours: isClosedClass(value.dayClass) ? 0 : (value.hours ?? 0),
  dayClass: value.dayClass,
  note: value.note.trim(),
});

export const forMachine = (machine: string) => (machine === PLANT ? {} : { machineCode: machine });
export const whose = (machine: string) => (machine === PLANT ? "the plant" : machine);

/** The plant and its machines, the retired left out but for the one chosen (`current`). */
export const useMachineOptions = (current: string) => [
  { value: PLANT, label: "The whole plant" },
  ...AsyncResult.getOrElse(useAtomValue(allMachinesAtom), () => [])
    .filter((m) => m.active || m.code === current)
    .map((m) => ({ value: m.code, label: `${m.code} · ${m.description}` })),
];

/** Hours set the kind of day unless staff choose it. */
export const hoursSetKind = (form: {
  readonly getFieldValue: (name: "dayClass") => CalendarDayClass;
  readonly setFieldValue: (name: "dayClass", value: CalendarDayClass) => void;
}) => ({
  onChange: ({ value }: { readonly value: number | undefined }) => {
    const open = (value ?? 0) > 0;
    if (open !== isClosedClass(form.getFieldValue("dayClass"))) return;
    form.setFieldValue("dayClass", open ? "short" : "closed");
  },
});
