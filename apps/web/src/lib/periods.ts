import { addDays, monthKey, todayIso } from "@/lib/format";

/** The stretches of days a From and To can be set to in one go, as the choices list them. */
export const periods = ["week", "month", "last-month", "year", "last-year"] as const;
export type Period = (typeof periods)[number];

export const periodLabels: Record<Period, string> = {
  week: "This week",
  month: "This month",
  "last-month": "Last month",
  year: "This year",
  "last-year": "Last year",
};

export interface DayRange {
  readonly from: string;
  readonly to: string;
}

/** The whole calendar months `first` to `last`, counted from the one `today` is in. */
export const monthsFrom = (first: number, last: number, today = todayIso()): DayRange => ({
  from: `${monthKey(today, first)}-01`,
  to: addDays(`${monthKey(today, last + 1)}-01`, -1),
});

/** A period's first and last day: all of it, also the days still to come. A week starts on Monday. */
export const periodDays = (period: Period, today = todayIso()): DayRange => {
  const year = Number(today.slice(0, 4));
  switch (period) {
    case "week": {
      const sinceMonday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
      const from = addDays(today, -sinceMonday);
      return { from, to: addDays(from, 6) };
    }
    case "month":
      return monthsFrom(0, 0, today);
    case "last-month":
      return monthsFrom(-1, -1, today);
    case "year":
      return { from: `${year}-01-01`, to: `${year}-12-31` };
    case "last-year":
      return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
  }
};

/** Which to name when the dates are the start of several: a report opened on the 1st is of the month. */
const likeliest: ReadonlyArray<Period> = ["month", "year", "week", "last-month", "last-year"];

/** The period these dates are, or null. One that stops at today, as most reports open, counts too. */
export const periodOf = (
  from: string | undefined,
  to: string | undefined,
  today = todayIso(),
): Period | null => {
  const starting = likeliest.filter((period) => periodDays(period, today).from === from);
  return (
    starting.find((period) => periodDays(period, today).to === to) ??
    (to === today ? (starting[0] ?? null) : null)
  );
};
