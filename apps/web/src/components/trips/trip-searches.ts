import { day, literal, searchParams, string } from "@/lib/search-params";

// Alone in its file: every page loads what routes read.

const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** A day as a link gives it. */
export const isoDate = (value: unknown) => {
  const s = string(value);
  return s && ISO.test(s) ? s : undefined;
};

/** What a list of trips is narrowed to. */
export const tripListSearch = searchParams({
  from: day,
  to: day,
  /** Outstanding (planned or out) unless set. */
  status: literal(["outstanding", "all", "planned", "dispatched", "done"]),
  truck: string,
  driver: string,
});
