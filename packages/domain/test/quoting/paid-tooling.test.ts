import { describe, expect, it } from "vitest";
import { type OneTimeCharge, settleTooling, withToolingUnpaid } from "../../src/quoting/index.ts";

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
const charge = (description: string, value: number) => ({ description, value, invoiced: false });
const order = {
  orderNo: 1234,
  cancelled: false,
  itemCancelled: false,
  quantities: [1000],
  charges: [charge("Cutting die", 400), charge("Print plates", 150)],
};
const cancelled = { ...order, cancelled: true, itemCancelled: true };
const ordered = { quoteId: 7, inputs, results, orders: [order] };

describe("tooling an earlier order paid for", () => {
  it("marks what was billed as paid, and leaves the die no order used", () => {
    const settled = settleTooling({ inputs }, [ordered]);
    expect(settled?.inputs).toEqual({
      dieProcesses: [
        { fromQty: 0, die: { cost: 400, status: "paid" } },
        { fromQty: 5000, die: { cost: 900 } },
      ],
      print: { plateCost: 150, status: "paid" },
      oneTimeCharges: [{ label: "Cutting die", amount: 80, status: "on_file" }],
      toolingPaidOn: 1234,
      toolingPaidFrom: [7],
    });
    expect([...(settled?.paid?.kinds ?? [])].sort()).toEqual(["die", "plates"]);
    // For another customer it is charged for again.
    expect(withToolingUnpaid(settled!.inputs)).toEqual(inputs);
  });

  it("still bills a die at another amount: it is a new one", () => {
    const changed = { ...inputs, print: { plateCost: 220 } };
    expect(settleTooling({ inputs: changed }, [ordered])?.inputs.print).toEqual({ plateCost: 220 });
  });

  it("leaves a die set back to New as new, until another order pays for one", () => {
    const first = settleTooling({ inputs }, [ordered])!.inputs;
    const remade = { ...first, print: { plateCost: 150 } };
    expect(settleTooling({ inputs: remade }, [ordered])).toBeNull();
    const later = { ...ordered, quoteId: 8, orders: [{ ...order, orderNo: 1300 }] };
    expect(settleTooling({ inputs: remade }, [ordered, later])?.inputs).toMatchObject({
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
    const quotes = [{ ...ordered, inputs: custom, results: priced }];
    const paid = settleTooling({ inputs: custom, results: priced }, quotes);
    expect(paid?.results).toEqual({
      columns: priced.columns,
      oneTime: [
        { key: "die", kind: "die", label: "die", amount: 0, status: "paid", paidOnOrder: 1234 },
      ],
    });
    // Spread into the price, the plates are still in it.
    expect(paid?.inputs.tooling[1]).toEqual(custom.tooling[1]);

    // The order is cancelled: both are as they were, but for which order it was.
    const again = settleTooling(paid!, [{ ...quotes[0]!, orders: [cancelled] }]);
    expect(again?.results).toEqual(priced);
    expect(again?.inputs).toEqual({
      ...custom,
      toolingBilledAgain: { orderNo: 1234, cancelled: true },
    });
    expect(again?.again).toMatchObject({ labels: ["die"], orderNo: 1234 });
  });

  it("goes by which order carries the charge", () => {
    const paidWith = (...orders: ReadonlyArray<typeof order>) =>
      settleTooling({ inputs }, [{ ...ordered, orders }])?.paid ?? null;
    expect(paidWith(cancelled)).toBeNull();
    // Invoiced before it was cancelled, or billed under other words at the same amount.
    const invoiced = order.charges.map((c) => ({ ...c, invoiced: true }));
    expect(paidWith({ ...cancelled, charges: invoiced })?.orderNo).toBe(1234);
    expect([...paidWith({ ...order, charges: [charge("ZZ T-12", 400)] })!.kinds]).toEqual(["die"]);
    // A repeat order was not asked to pay.
    expect(paidWith(cancelled, { ...order, orderNo: 1300, charges: [] })).toBeNull();
  });

  it("keeps the tooling an order still pays for when another is cancelled", () => {
    const first = settleTooling({ inputs }, [ordered])!.inputs;
    const removed = { ...order, charges: [charge("Cutting die", 400)] };
    const settled = settleTooling({ inputs: first }, [{ ...ordered, orders: [removed] }]);
    expect(settled?.inputs).toMatchObject({
      dieProcesses: [{ die: { status: "paid" } }, {}],
      print: { plateCost: 150 },
      toolingPaidOn: 1234,
      toolingBilledAgain: { orderNo: 1234, cancelled: false },
    });
    expect(settled?.paid).toBeNull();
  });
});
