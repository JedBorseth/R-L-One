import type { CalendarDay, Machine } from "@rl-one/domain";
import { formatDate } from "@/lib/format";

/**
 * The days of a year the plant is closed, as due dates and the delivery schedule count them
 * (`plant_machines_shut` in the database): the plant's own day says, else a day more than half of
 * the machines in use are closed on is the plant's too. The old system's holidays came over that
 * way, machine by machine.
 */
export const plantClosedDays = (
  days: ReadonlyArray<Pick<CalendarDay, "day" | "hours" | "machineCode">>,
  machines: ReadonlyArray<Pick<Machine, "code" | "active">>,
): ReadonlyArray<string> => {
  const inUse = new Set(machines.filter((m) => m.active).map((m) => m.code));
  const plant = new Map<string, boolean>();
  const shut = new Map<string, number>();
  for (const d of days) {
    if (d.machineCode === null) plant.set(d.day, d.hours === 0);
    else if (d.hours === 0 && inUse.has(d.machineCode)) {
      shut.set(d.day, (shut.get(d.day) ?? 0) + 1);
    }
  }
  return [...new Set([...plant.keys(), ...shut.keys()])]
    .filter((day) => plant.get(day) ?? 2 * (shut.get(day) ?? 0) > inUse.size)
    .sort();
};

/** What Setup says of a year: which closed days are there, and that the rest are to be added. */
export const closedDaysWords = (year: number, closed: ReadonlyArray<string>) =>
  closed.length === 0
    ? `${year} has no closed days: add its holidays.`
    : `${year} has ${closed.length} closed day${closed.length === 1 ? "" : "s"} (${closed.map((d) => formatDate(d)).join(", ")}): add the rest if any are missing.`;
