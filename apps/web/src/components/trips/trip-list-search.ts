import { day, literal, searchParams, string } from "@/lib/search-params";

/** What a list of trips is narrowed to. Alone in its file: every page loads what routes read. */
export const tripListSearch = searchParams({
  from: day,
  to: day,
  /** Outstanding (planned or out) unless set. */
  status: literal(["outstanding", "all", "planned", "dispatched", "done"]),
  truck: string,
  driver: string,
});
