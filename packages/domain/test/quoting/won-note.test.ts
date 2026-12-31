import { describe, expect, it } from "vitest";
import { readWonNote, wonNote } from "../../src/quoting/won-note.ts";

describe("what a customer said yes to", () => {
  it("reads back as it was entered, for the convert dialog to start from", () => {
    const answer = {
      quantity: 2500,
      customerPo: "ZZ-PO 77",
      wantedBy: "2027-02-09",
      note: "Two deliveries\nCall first",
    };
    const text = wonNote(answer);
    expect(text).toBe(
      "Quantity: 2500\nPO: ZZ-PO 77\nWanted by: 02/09/27\nTwo deliveries\nCall first",
    );
    expect(readWonNote(text)).toEqual(answer);
  });

  it("keeps a note typed as words as a note, guessing nothing from it", () => {
    expect(readWonNote("They want 500, PO to follow")).toEqual({
      quantity: null,
      customerPo: "",
      wantedBy: null,
      note: "They want 500, PO to follow",
    });
    expect(wonNote({ quantity: null, customerPo: " ", wantedBy: null, note: " " })).toBe("");
  });
});
