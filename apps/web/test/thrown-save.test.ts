import { UpdateCustomerInput } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { whyThrown } from "../src/lib/thrown-save.ts";

const thrownBy = (run: () => unknown): unknown => {
  try {
    run();
  } catch (thrown) {
    return thrown;
  }
  return undefined;
};

describe("a save a form's own code could not make", () => {
  it("says which box to check", () => {
    const thrown = thrownBy(() =>
      Schema.decodeUnknownSync(UpdateCustomerInput)({ code: "ZZTEST", deliveryCode: "" }),
    );
    expect(whyThrown(thrown)).toMatch(/^Check the delivery code\./);
  });

  it("leaves everything else alone", () => {
    expect(whyThrown(new Error("ResizeObserver loop"))).toBeNull();
    expect(whyThrown(undefined)).toBeNull();
  });
});
