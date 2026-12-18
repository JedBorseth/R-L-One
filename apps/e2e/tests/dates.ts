/** RL One's business calendar (BUSINESS_TIME_ZONE in packages/domain). CI runs on UTC. */
const TIME_ZONE = "America/Vancouver";

/** Today's date in Vancouver, "YYYY-MM-DD". */
export const businessToday = () => new Date().toLocaleDateString("en-CA", { timeZone: TIME_ZONE });

/** The Vancouver date `days` from today (negative for the past), "YYYY-MM-DD". */
export const businessDaysFromToday = (days: number) => {
  const date = new Date(`${businessToday()}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/** A date as RL One shows it, MM/DD/YY: "2026-12-11" → "12/11/26". */
export const shownDate = (iso: string) =>
  `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(2, 4)}`;
