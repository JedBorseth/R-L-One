import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { TaxCodeAttributes } from "../src/index.ts";

const valid = Schema.is(TaxCodeAttributes);

describe("TaxCodeAttributes", () => {
  it("takes a plain rate, or components that add up to it", () => {
    expect(valid({ ratePct: 13 })).toBe(true);
    expect(valid({ ratePct: 13, registrationNo: "ZZ1" })).toBe(true);
    expect(
      valid({
        ratePct: 12,
        components: [
          { name: "GST", ratePct: 5 },
          { name: "PST", ratePct: 7, registrationNo: "ZZ2" },
        ],
      }),
    ).toBe(true);
  });

  it("refuses components whose rates do not add up", () => {
    expect(
      valid({
        ratePct: 12,
        components: [
          { name: "GST", ratePct: 5 },
          { name: "PST", ratePct: 6 },
        ],
      }),
    ).toBe(false);
    expect(valid({ ratePct: 5, components: [{ name: "", ratePct: 5 }] })).toBe(false);
  });
});
