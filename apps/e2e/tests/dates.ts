import type { Locator } from "@playwright/test";

/** RL One's business calendar (BUSINESS_TIME_ZONE in packages/domain). CI runs on UTC. */
const TIME_ZONE = "America/Vancouver";

/** Today's date in Vancouver, "YYYY-MM-DD". */
export const businessToday = () => new Date().toLocaleDateString("en-CA", { timeZone: TIME_ZONE });

/** The date `days` after `iso` (negative for before), "YYYY-MM-DD". */
export const addDays = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/**
 * The Vancouver date `days` calendar days from today (negative for the past), "YYYY-MM-DD".
 * It knows nothing of weekends, holidays or a machine's closed days: a job planned on it may
 * land on a later day, so read the planned day back (planOperation returns it) rather than
 * expecting this one.
 */
export const businessDaysFromToday = (days: number) => addDays(businessToday(), days);

/** The Monday of the week `iso` is in. */
export const mondayOf = (iso: string) =>
  addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7));

/** The first Monday after today, in Vancouver. */
export const nextMonday = () => addDays(mondayOf(businessToday()), 7);

/** A date as RL One shows it, MM/DD/YY: "2026-12-11" → "12/11/26". */
export const shownDate = (iso: string) =>
  `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(2, 4)}`;

/** Fills a date with a time ("2027-01-15T14:05", the plant's): a date box and a time box. */
export const fillMoment = async (form: Locator, label: string, moment: string) => {
  await form.getByLabel(label).fill(moment.slice(0, 10));
  await form.getByLabel("At what time").fill(moment.slice(11, 16));
};
