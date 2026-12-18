/**
 * Why the old system would refuse a booking on a step (PCKt003): its job sheet has not been
 * printed ("WORKS DOCUMENTS HAVE NOT BEEN PRINTED"), or nothing has reached the step from the
 * one before it ("OPERATION IS NOT LOADED"). RL One warns and books anyway, by the owner's
 * decision of 2026-12-18 (docs/departures.md, "Booking rules").
 */
export type BookingWarning = "sheet_not_printed" | "not_loaded";

/** The warning for a step, or null when the old system would take the booking. */
export const bookingWarning = (sheetPrinted: boolean, loadedQty: number): BookingWarning | null =>
  !sheetPrinted ? "sheet_not_printed" : loadedQty <= 0 ? "not_loaded" : null;

/** The warning in a few words, for a flag or a line of a table. */
export const bookingWarningShort = (
  warning: BookingWarning,
  previousMachineCode?: string | null,
): string =>
  warning === "sheet_not_printed"
    ? "Job sheet not printed"
    : `Nothing here yet from ${previousMachineCode ?? "the step before"}`;

/** The warning as a question, before something is booked: the answer is to book it anyway. */
export const bookingWarningText = (warning: BookingWarning, what = "book"): string =>
  warning === "sheet_not_printed"
    ? `Job sheet not printed: ${what} anyway?`
    : `Nothing has reached this step from the one before it yet: ${what} anyway?`;
