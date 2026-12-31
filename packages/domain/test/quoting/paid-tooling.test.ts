import { describe, expect, it } from "vitest";
import {
  type OneTimeCharge,
  withChargesPaid,
  withToolingPaid,
  withToolingUnpaid,
} from "../../src/quoting/index.ts";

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
const ordered = { quoteId: 7, orderNo: 1234, inputs, results, quantities: [1000] };

describe("tooling an earlier order paid for", () => {
  it("marks what was billed as paid, and leaves the die no order used", () => {
    const { inputs: next, kinds } = withToolingPaid(inputs, [ordered]);
    expect(next).toEqual({
      dieProcesses: [
        { fromQty: 0, die: { cost: 400, status: "paid" } },
        { fromQty: 5000, die: { cost: 900 } },
      ],
      print: { plateCost: 150, status: "paid" },
      oneTimeCharges: [{ label: "Cutting die", amount: 80, status: "on_file" }],
      toolingPaidOn: 1234,
      toolingPaidFrom: [7],
    });
    expect([...kinds].sort()).toEqual(["die", "plates"]);
    // For another customer it is charged for again.
    expect(withToolingUnpaid(next)).toEqual(inputs);
  });

  it("still bills a die at another amount: it is a new one", () => {
    const changed = { ...inputs, print: { plateCost: 220 } };
    const paid = withToolingPaid(changed, [ordered]);
    expect(paid.inputs.print).toEqual({ plateCost: 220 });
  });

  it("leaves a die set back to New as new, until another order pays for one", () => {
    const first = withToolingPaid(inputs, [ordered]).inputs;
    const remade = { ...first, print: { plateCost: 150 } };
    expect(withToolingPaid(remade, [ordered]).inputs).toBe(remade);
    const later = { ...ordered, quoteId: 8, orderNo: 1300 };
    expect(withToolingPaid(remade, [ordered, later]).inputs).toMatchObject({
      print: { plateCost: 150, status: "paid" },
      toolingPaidFrom: [7, 8],
    });
  });

  it("takes only what is charged off a quote already priced, and leaves its prices", () => {
    const custom = {
      tooling: [
        { desc: "Cutting die", cost: 400, billing: "separate" },
        { desc: "Print plates", cost: 150, billing: "absorb" },
      ],
    };
    const priced = { ...billed(["die", 400]), columns: [{ qty: 500, price: 2 }] };
    const paid = withChargesPaid({ inputs: custom, results: priced }, [
      { ...ordered, inputs: custom, results: priced },
    ]);
    expect(paid?.results).toEqual({
      columns: priced.columns,
      oneTime: [
        { key: "die", kind: "die", label: "die", amount: 0, status: "paid", paidOnOrder: 1234 },
      ],
    });
    // Spread into the price, the plates are still in it.
    expect(paid?.inputs.tooling[1]).toEqual(custom.tooling[1]);
  });
});
