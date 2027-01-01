import { describe, expect, it } from "vitest";
import { describeError } from "../src/lib/errors.ts";
import { BOX_UNREAD, savesWhatIsTyped } from "../src/lib/pressed-button.ts";

describe("which saves stop at a box that can't be read", () => {
  it("stops what may hold the typed date or number", () => {
    for (const tag of ["createDraftDespatch", "updateTrip", "setWorkingWeekDay", "unheardOf"]) {
      expect(savesWhatIsTyped(tag), tag).toBe(true);
    }
    // Named like a removal, but it goes by two typed dates.
    expect(savesWhatIsTyped("clearCalendarDays")).toBe(true);
  });

  it("lets through what takes something away and what is a person's own", () => {
    for (const tag of ["deleteQuote", "discardTimer", "voidInvoice", "setRecordWatch"]) {
      expect(savesWhatIsTyped(tag), tag).toBe(false);
    }
  });

  it("answers the screen in the words of the message about the box", () => {
    const message = "Check Ship date first. Finish the date, like 01/15/27.";
    expect(describeError({ _tag: BOX_UNREAD, message })).toBe(message);
  });
});
