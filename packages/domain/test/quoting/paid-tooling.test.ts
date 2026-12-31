import { describe, expect, it } from "vitest";
import { type OneTimeCharge, withToolingPaid, withToolingUnpaid } from "../../src/quoting/index.ts";

const billed = (...charges: ReadonlyArray<readonly [OneTimeCharge["kind"], number]>) => ({
  oneTime: charges.map(([kind, amount]) => ({ key: kind, kind, label: kind, amount })),
});
const inputs = {
  dieProcesses: [
    { fromQty: 0, die: { cost: 400 } },
    { fromQty: 5000, die: { cost: 900 } },
  ],
  print: { plateCost: 150 },
  oneTimeCharges: [{ label: "Cutting die", amount: 80, status: "on_file" }],
};
const results = billed(["die", 400], ["die", 900], ["plates", 150]);

describe("tooling an earlier order paid for", () => {
  it("marks what was billed as paid, and leaves the die no order used", () => {
    const { inputs: next, kinds } = withToolingPaid(inputs, 1234, [
      { inputs, results, quantities: [1000] },
    ]);
    expect(next).toEqual({
      dieProcesses: [
        { fromQty: 0, die: { cost: 400, status: "paid" } },
        { fromQty: 5000, die: { cost: 900 } },
      ],
      print: { plateCost: 150, status: "paid" },
      oneTimeCharges: [{ label: "Cutting die", amount: 80, status: "on_file" }],
      toolingPaidOn: 1234,
    });
    expect([...kinds].sort()).toEqual(["die", "plates"]);
    // For another customer it is charged for again.
    expect(withToolingUnpaid(next)).toEqual(inputs);
  });

  it("still bills a die at another amount: it is a new one", () => {
    const changed = { ...inputs, print: { plateCost: 220 } };
    const paid = withToolingPaid(changed, 1234, [{ inputs, results, quantities: [1000] }]);
    expect(paid.inputs.print).toEqual({ plateCost: 220 });
  });
});
