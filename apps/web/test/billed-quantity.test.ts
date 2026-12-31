import { expect, it } from "vitest";
import { fewestBilled } from "../src/components/invoices/billed-quantity.ts";

const line = (over: Partial<Parameters<typeof fewestBilled>[0]> = {}) => ({
  isCharge: false,
  despatchLineId: 7,
  quantity: 600,
  raisedQuantity: 600,
  returnedQuantity: 0,
  ...over,
});
const problem = (
  outcome: "short" | "refused",
  shortLines: ReadonlyArray<{ despatchLineId: number; delivered: number }> = [],
) => ({ despatchNo: 1, outcome, note: "", shortLines });

it("opens a goods line's quantity only when goods did not arrive, came back, or were billed fewer", () => {
  // Nothing wrong: what shipped is billed.
  expect(fewestBilled(line(), null)).toBeNull();
  expect(fewestBilled(line({ despatchLineId: null }), null)).toBeNull();
  // Came back and not credited: down to what the customer kept.
  expect(fewestBilled(line({ returnedQuantity: 100 }), null)).toBe(500);
  // Lowered before: it can be put right, whether or not anything still says why.
  expect(fewestBilled(line({ quantity: 500 }), null)).toBe(0);
  // A delivery problem opens the lines it counted, or all of them when nobody counted.
  expect(fewestBilled(line(), problem("short"))).toBe(0);
  expect(fewestBilled(line(), problem("refused"))).toBe(0);
  const counted = problem("short", [{ despatchLineId: 8, delivered: 5 }]);
  expect(fewestBilled(line(), counted)).toBeNull();
  expect(fewestBilled(line({ despatchLineId: 8 }), counted)).toBe(0);
});
