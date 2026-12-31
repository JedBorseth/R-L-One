import { describe, expect, it } from "vitest";
import { intakeDraftOf, intakeOf } from "../src/components/quote-requests/intake-fields";

const blank = intakeDraftOf({});

describe("what a quote request's boxes say", () => {
  it("takes sizes as fractions or decimals", () => {
    expect(intakeOf({ ...blank, length: "5 1/8", width: "12.5", depth: ".5" })).toEqual({
      intake: { length: 5.125, width: 12.5, depth: 0.5 },
    });
    expect(intakeOf({ ...blank, firstQuantity: "1,500" })).toEqual({
      intake: { firstQuantity: 1500 },
    });
  });

  it("names the box that is wrong", () => {
    const wrong = (draft: Partial<typeof blank>) => {
      const read = intakeOf({ ...blank, length: "10", ...draft });
      return "error" in read ? read.error : null;
    };
    expect(wrong({ width: "about 5" })).toMatch(/^Width: /);
    expect(wrong({ depth: "0" })).toMatch(/^Depth: /);
    expect(wrong({ futureQuantity: "lots" })).toMatch(/^Later quantity: /);
    expect(wrong({ firstQuantity: "1.5" })).toMatch(/^First quantity: /);
  });
});
