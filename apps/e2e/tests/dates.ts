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

/** The first Monday after today, in Vancouver. */
export const nextMonday = () => {
  const today = businessToday();
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  return addDays(today, weekday === 0 ? 1 : 8 - weekday);
};

/** A date as RL One shows it, MM/DD/YY: "2026-12-11" → "12/11/26". */
export const shownDate = (iso: string) =>
  `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(2, 4)}`;
