import type { OrderLineJob } from "@rl-one/domain";
import { expect, it } from "vitest";
import { jobsToPrint } from "../src/components/orders/jobs-to-print.ts";

const job = (woNo: number, more: Partial<OrderLineJob> = {}) =>
  ({ woNo, status: "open", kitWoNo: null, splitFrom: null, ...more }) as OrderLineJob;

it("prints an order's open jobs in line order, each line's own before the ones made for it", () => {
  const lines = [
    { id: 12, lineNo: 2 },
    { id: 11, lineNo: 1 },
    { id: 13, lineNo: 3 },
  ];
  const byLine = new Map([
    [11, [job(103, { splitFrom: 104 }), job(104, { status: "in_progress" })]],
    [12, [job(102, { kitWoNo: 105 }), job(105), job(106, { status: "cancelled", kitWoNo: 105 })]],
    [13, [job(101, { status: "complete" })]],
  ]);
  expect(jobsToPrint(lines, byLine).map((j) => j.woNo)).toEqual([104, 103, 105, 102]);
});
