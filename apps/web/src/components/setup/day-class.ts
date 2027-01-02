import type { CalendarDayClass } from "@rl-one/domain";

export const dayClassLabel = (dayClass: CalendarDayClass) =>
  dayClass === "normal"
    ? "Normal"
    : (dayClassOptions.find((o) => o.value === dayClass)?.label ?? dayClass);

/** The classes a day can be set to, as the calendar names them. */
export const dayClassOptions: ReadonlyArray<{ value: CalendarDayClass; label: string }> = [
  { value: "closed", label: "Closed" },
  { value: "holiday", label: "Holiday" },
  { value: "short", label: "Short day" },
  { value: "normal", label: "Normal working day" },
  { value: "catch_up", label: "Catch-up or overtime" },
];
