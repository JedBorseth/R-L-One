import type { ProductionBooking } from "@rl-one/domain";

/**
 * Who ran it, and whoever worked it with them, though the hours are the operator's. A correction
 * has no operator of its own: it says who made it.
 */
export const bookedBy = (
  b: Pick<ProductionBooking, "operatorCode" | "helperNames" | "correctedBy">,
  operatorName: (code: string) => string = (code) => code,
): string =>
  b.operatorCode === null && b.correctedBy
    ? `Corrected by ${b.correctedBy}`
    : [b.operatorCode && operatorName(b.operatorCode), ...b.helperNames]
        .filter(Boolean)
        .join(" + ");
