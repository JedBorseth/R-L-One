import { businessDate, type ProductionBooking } from "@rl-one/domain";
import { formatDate } from "@/lib/format";

/**
 * "Corrected by ZZ Office on 01/02/27". A correction counts on the day of the booking it puts
 * right, so the day it was made is only said here; left out when it was that same day.
 */
export const correctedText = (
  b: Pick<ProductionBooking, "correctedBy" | "bookedAt" | "createdAt">,
): string => {
  const made = businessDate(b.createdAt);
  return `Corrected by ${b.correctedBy}${made === businessDate(b.bookedAt) ? "" : ` on ${formatDate(made)}`}`;
};

/**
 * Who ran it, and whoever worked it with them, though the hours are the operator's. A correction
 * has no operator of its own: it says who made it.
 */
export const bookedBy = (
  b: Pick<
    ProductionBooking,
    "operatorCode" | "helperNames" | "correctedBy" | "bookedAt" | "createdAt"
  >,
  operatorName: (code: string) => string = (code) => code,
): string =>
  b.operatorCode === null && b.correctedBy
    ? correctedText(b)
    : [b.operatorCode && operatorName(b.operatorCode), ...b.helperNames]
        .filter(Boolean)
        .join(" + ");
