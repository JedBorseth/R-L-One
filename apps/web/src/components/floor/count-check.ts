import { formatInteger } from "@/lib/format";

/** More than this many times what is planned is asked about first, for a slipped digit. */
const SUSPICIOUS = 1.5;

/**
 * Why a typed count looks wrong, or null when it doesn't. A job number is short enough to pass
 * for a quantity, so a job sheet scanned into the count is recognised by the number itself.
 */
export const countDoubt = (count: {
  readonly woNo: number;
  readonly plannedQty: number;
  readonly bookedQty: number;
  readonly goodQty: number;
  readonly scrapQty: number;
}): string | null => {
  const { woNo, plannedQty, bookedQty, goodQty, scrapQty } = count;
  if (goodQty === woNo || scrapQty === woNo) {
    return `${woNo} is this job's number. Was the job sheet scanned into the count?`;
  }
  if (
    plannedQty > 0 &&
    goodQty + scrapQty > 0 &&
    bookedQty + goodQty + scrapQty > plannedQty * SUSPICIOUS
  ) {
    return `That is a lot more than the ${formatInteger(plannedQty)} planned.`;
  }
  return null;
};
